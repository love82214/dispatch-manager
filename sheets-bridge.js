'use strict';
/* Explicit, date-bound Google Sheets bridge. No token or user data in source. */
const SheetsBridge = (() => {
  const normal = '正常派車', stopped = '停用';
  const scopeRoot = 'https://www.googleapis.com/auth/spreadsheets';
  const columns = ['captain','driver','task'];
  const labels = {captain:'車長',driver:'駕駛',task:'任務',status:'狀態'};
  const colors = {'1':'#00FF00','2':'#FFFF00','3':'#00FFFF','7':'#A2C4C9','8':'#EA9999','H':'#F4CCCC','K':'#FF0000'};
  const text = c => String(c?.formattedValue ?? c?.userEnteredValue?.stringValue ?? '').trim();
  function color(c) {
    const f = c?.effectiveFormat ?? c?.userEnteredFormat;
    const rgb = f?.backgroundColorStyle?.rgbColor ?? f?.backgroundColor;
    return rgb ? '#' + ['red','green','blue'].map(k=>Math.round((rgb[k]??0)*255).toString(16).padStart(2,'0')).join('').toUpperCase() : '';
  }
  function config(input) {
    const raw = input.file.trim();
    const match = raw.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
    const id = match?.[1] ?? raw;
    const tab = input.tab.trim(), start = Number(input.start), end = Number(input.end);
    if (!/^[A-Za-z0-9_-]{10,}$/.test(id) || !tab || tab.length>100 || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<1 || end<start+3 || end-start>502) throw Error('請確認試算表網址、工作表及起訖列（最多500筆資料列）。');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw Error('請先選擇作業日期');
    return {id,tab,start,end,date:input.date,range:"'"+tab.replace(/'/g,"''")+"'!A"+start+":J"+end};
  }
  function parse(response, ctx) {
    const sheet=response.sheets?.[0], grid=sheet?.data?.[0];
    if (!grid || sheet.properties?.title!==ctx.tab || (grid.startColumn??0)!==0 || (grid.startRow??0)!==ctx.start-1) throw Error('讀取範圍與設定不一致');
    const rows=grid.rowData??[], title=text(rows[0]?.values?.[0]);
    if (!title.startsWith(ctx.date) || !/派車/.test(title) || !/^\d{4}-\d{2}-\d{2}(?:\s|　|$)/.test(title)) throw Error('日期標題不符，拒絕同步：範圍第一列 A 欄須為所選日期的派車標題');
    const headers = rows[2]?.values??[];
    for (const offset of [0,5]) {
      if (!['','停用','狀態'].includes(text(headers[offset])) || !['','車號'].includes(text(headers[offset+1])) || ['車長','駕駛','任務'].some((name,j)=>text(headers[offset+2+j])!==name)) throw Error('第三列必須為左右各一組停用、車號、車長、駕駛、任務表頭');
    }
    const cars=[], seen=new Set(), warnings=[];
    for (let i=3;i<rows.length;i++) {
      const v=rows[i].values??[];
      for (const offset of [0,5]) {
        const raw=text(v[offset+1]);
        if (!raw) {
          if ([0,2,3,4].some(k=>text(v[offset+k]) || v[offset+k]?.userEnteredValue?.formulaValue || (k===0&&color(v[offset+k])==='#FF0000'))) throw Error('第 '+(ctx.start+i)+' 列存在無車號的資料，請縮小範圍或修正');
          continue;
        }
        const id=raw.normalize('NFKC').toUpperCase().replace(/[－—–−]/g,'-').replace(/\s/g,'');
        if (!/^軍[A-Z0-9]+-\d+$/.test(id)) throw Error('第 '+(ctx.start+i)+' 列車號格式不符');
        if (seen.has(id)) throw Error('試算表出現重複車號：'+id);
        seen.add(id);
        if (/^軍9-/.test(id)) {warnings.push(id+'：沿用軍9排除規則');continue;}
        const statusText=text(v[offset]), statusColor=color(v[offset]);
        if (statusText && !['停用','正常派車'].includes(statusText)) throw Error(id+'：狀態標記不明');
        const isStopped=statusColor==='#FF0000';
        if ((statusText==='停用'&&!isStopped)||(statusText==='正常派車'&&isStopped)) throw Error(id+'：狀態文字與底色不一致');
        const prefix=id.match(/^軍([A-Z0-9]+)-/)[1], vehicleColor=color(v[offset+1]);
        if (colors[prefix] && vehicleColor!==colors[prefix]) warnings.push(id+'：車種底色與車號前綴不一致（以車號或既有手動設定為準）');
        const fields=[0,2,3,4].map(k=>v[offset+k]);
        const formula=fields.some(c=>c?.userEnteredValue?.formulaValue);
        const values=columns.map((k,j)=>text(v[offset+j+2]));
        if (values.some(x=>x.length>80 || /[\r\n]/.test(x))) throw Error(id+'：欄位過長或包含換行');
        cars.push({id,status:isStopped?stopped:normal,captain:values[0],driver:values[1],task:values[2],row:ctx.start-1+i,col:offset,sheetId:sheet.properties.sheetId,formula,vehicleColor,statusColor,statusText,raw,rawValues:fields.map(c=>c?.userEnteredValue??null)});
      }
    }
    if (!cars.length) throw Error('沒有可同步車輛');
    return {title,cars,warnings};
  }
  function pullPlan(remote, local, units) {
    const map=new Map(local.map(c=>[c.id,c])), next=local.map(c=>({...c})), diffs=[];
    for (const r of remote.cars) {
      const old=map.get(r.id);
      if (!old) {
        const unit=units[r.id];
        if (!unit) throw Error(r.id+'：請指定新增車輛的排組');
        next.push({id:r.id,unit,status:r.status,captain:r.captain,driver:r.driver,task:r.task,note:'',checked:false});
        diffs.push(r.id+' 新增至 '+unit+'｜'+r.status+'｜'+r.captain+'、'+r.driver+'｜'+(r.task||'無任務'));
        continue;
      }
      const row=next.find(c=>c.id===r.id);
      const status=r.status===stopped?stopped:old.status===stopped?normal:old.status;
      for (const k of [...columns,'status']) {
        const value=k==='status'?status:r[k];
        if ((row[k]??'')!==value) {diffs.push(r.id+' '+labels[k]+'：'+(row[k]||'空白')+' → '+(value||'空白'));row[k]=value;row.checked=false;}
      }
    }
    return {next,diffs};
  }
  function pushPlan(remote, local) {
    const map=new Map(local.map(c=>[c.id,c])), requests=[],diffs=[],warnings=[];
    for (const r of remote.cars) {
      const l=map.get(r.id);
      if (!l) {warnings.push(r.id+'：本機無此車，略過');continue;}
      const add=(col,cell,fields)=>requests.push({updateCells:{start:{sheetId:r.sheetId,rowIndex:r.row,columnIndex:r.col+col},rows:[{values:[cell]}],fields}});
      for (const [i,k] of columns.entries()) {
        const value=l[k]??'';
        if (typeof value!=='string'||value.length>80||value.trim()!==value||/[\r\n]/.test(value)) throw Error(r.id+'：本機欄位格式不符，請先修正');
        if (value===r[k]) continue;
        if (r.formula) throw Error(r.id+'：含公式的列不得寫入');
        add(i+2,value?{userEnteredValue:{stringValue:value}}:{},'userEnteredValue');
        diffs.push(r.id+' '+labels[k]+'：'+(r[k]||'空白')+' → '+(value||'空白'));
      }
      if (![normal,stopped].includes(l.status)) {warnings.push(r.id+'：'+l.status+' 無法以紅色停用標記表達，保留試算表狀態');continue;}
      if (l.status===r.status) continue;
      if (r.formula) throw Error(r.id+'：含公式的列不得寫入');
      const stop=l.status===stopped;
      add(0,{...(stop?{userEnteredValue:{stringValue:stopped}}:{}),userEnteredFormat:{backgroundColorStyle:{rgbColor:{red:1,green:stop?0:1,blue:stop?0:1}},textFormat:{foregroundColorStyle:{rgbColor:stop?{red:1,green:1,blue:1}:{red:.09,green:.2,blue:.17}}}}},'userEnteredValue,userEnteredFormat.backgroundColorStyle,userEnteredFormat.textFormat.foregroundColorStyle');
      diffs.push(r.id+' 狀態：'+r.status+' → '+l.status);
    }
    const ids=new Set(remote.cars.map(c=>c.id));
    for(const l of local) if(!ids.has(l.id)) warnings.push(l.id+'：試算表無此車，不新增或刪除列');
    return {requests,diffs,warnings};
  }
  function verify(remote, expected) {
    const actual=remote.cars;
    return expected.every(e=>{const a=actual.find(c=>c.id===e.id);return a && [...columns,'status'].every(k=>a[k]===e[k]);}) && actual.length===expected.length;
  }
  let token='', writable=false, expires=0, library, epoch=0;
  function loadGIS() {
    if(globalThis.google?.accounts?.oauth2)return Promise.resolve();
    if(!library) library=new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;
      s.onload=()=>globalThis.google?.accounts?.oauth2?resolve():reject(Error('Google 授權元件未載入'));
      s.onerror=()=>reject(Error('Google 授權元件無法載入，請確認網路'));document.head.append(s);
    }).catch(e=>{library=null;throw e;});
    return library;
  }
  function connected(){return !!token&&Date.now()<expires;}
  function authorize(clientId,write,done) {
    const cid=clientId.trim();
    if(!/^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(cid))throw Error('請輸入 OAuth 網頁用戶端 ID');
    if(!globalThis.google?.accounts?.oauth2)throw Error('請先載入 Google 授權元件');
    const scope=scopeRoot+(write?'':'.readonly'), serial=++epoch;
    token='';writable=false;expires=0;
    const finish=(error)=>{if(serial===epoch)done(error);};
    google.accounts.oauth2.initTokenClient({client_id:cid,scope,include_granted_scopes:false,
      callback:r=>{if(serial!==epoch)return;if(r.error||!r.access_token||!google.accounts.oauth2.hasGrantedAllScopes(r,scope)){finish(Error('Google 未授予所選權限'));return;} token=r.access_token;writable=write;expires=Date.now()+Math.max(0,Number(r.expires_in??3600)-30)*1000;finish();},
      error_callback:e=>finish(Error('Google 授權未完成：'+(e.type??'未知錯誤')))
    }).requestAccessToken({prompt:'consent'});
  }
  function disconnect(){epoch++;const old=token;token='';writable=false;expires=0;if(old)globalThis.google?.accounts?.oauth2?.revoke(old,()=>{});}
  async function api(ctx, requests) {
    if(!connected())throw Error('請重新 Google 授權');
    if(requests&&!writable)throw Error('目前為唯讀授權');
    const url='https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(ctx.id);
    const query=new URLSearchParams({ranges:ctx.range,fields:'sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values(formattedValue,userEnteredValue,effectiveFormat(backgroundColor,backgroundColorStyle),userEnteredFormat(backgroundColor,backgroundColorStyle)))) )'.replace(/\s/g,'')});
    const res=await fetch(requests?url+':batchUpdate':url+'?'+query,{method:requests?'POST':'GET',headers:{Authorization:'Bearer '+token,...(requests?{'Content-Type':'application/json'}:{})},...(requests?{body:JSON.stringify({requests})}:{}),cache:'no-store'});
    if(!res.ok){if(res.status===401){disconnect();throw Error('Google 授權過期，請重新授權');}if(res.status===403)throw Error('Google 拒絕操作：請確認檔案分享權限及 API 授權');throw Error('Google Sheets HTTP '+res.status);}
    return res.json();
  }
  return {config,parse,pullPlan,pushPlan,verify,loadGIS,authorize,disconnect,connected,canPush:()=>connected()&&writable,read:async ctx=>parse(await api(ctx),ctx),write:(ctx,requests)=>api(ctx,requests)};
})();
