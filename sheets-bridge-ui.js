'use strict';
const SheetsBridgeUI = (() => {
  function bind(adapter) {
    const el=id=>document.getElementById(id), dialog=el('sheetsDialog');
    const inputs={client:el('sheetsClient'),file:el('sheetsFile'),tab:el('sheetsTab'),start:el('sheetsStart'),end:el('sheetsEnd'),mode:el('sheetsMode')};
    const PREF='dispatch-sheets-connection-v1';
    let busy=false, source=null, proposal=null, local=null, context=null, units={}, authorizedClient='', gisReady=false;
    function message(s){el('sheetsMessage').textContent=s;}
    function clearPlan(){proposal=null;el('sheetsDiff').textContent='';controls();}
    function resetSource(){source=null;local=null;context=null;units={};el('sheetsUnits').replaceChildren();el('sheetsSummary').textContent='';clearPlan();}
    function controls() {
      for (const node of [...Object.values(inputs),...el('sheetsUnits').querySelectorAll('select')]) node.disabled=busy;
      el('sheetsClose').disabled=busy;
      el('sheetsLoad').disabled=busy||gisReady;
      el('sheetsAuthorize').disabled=busy||!gisReady;
      el('sheetsDisconnect').disabled=busy||!SheetsBridge.connected();
      el('sheetsRead').disabled=busy||!SheetsBridge.connected();
      el('sheetsPull').disabled=busy||!source||!adapter.canChange();
      el('sheetsPush').disabled=busy||!source||!SheetsBridge.canPush()||!adapter.canChange();
      el('sheetsConfirm').disabled=busy||!proposal||!proposal.diffs.length||!adapter.canChange()||(proposal.direction==='push'&&!SheetsBridge.canPush());
    }
    function readConfig(){const date=adapter.snapshot().date;if(date!==el('sheetsDate').textContent)throw Error('作業日期已變更，請關閉後重新開啟同步。');return SheetsBridge.config({...Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value])),date});}
    function savePrefs() {
      try {localStorage.setItem(PREF,JSON.stringify(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value]))));}
      catch {message('連接設定無法保存在本機，這次仍可使用。');}
    }
    try {
      const saved=JSON.parse(localStorage.getItem(PREF)||'{}');
      for(const [k,v] of Object.entries(inputs)) if(typeof saved[k]==='string')v.value=saved[k];
    } catch {}
    function sameSnapshot(a,b){return a.date===b.date&&a.revision===b.revision&&JSON.stringify(a.rows)===JSON.stringify(b.rows);}
    function ensureCurrent() {
      if(!context||!local||!sameSnapshot(adapter.snapshot(),local)||JSON.stringify(readConfig())!==JSON.stringify(context)||!adapter.canChange())throw Error('作業日期、連接設定或本機資料已變更，請重新讀取並預覽。');
    }
    function display(remote,snap,ctx) {
      source=remote;local=snap;context=ctx;units={};
      const ids=new Set(snap.rows.map(c=>c.id)), missing=remote.cars.filter(c=>!ids.has(c.id));
      const remoteIds=new Set(remote.cars.map(c=>c.id)), localOnly=snap.rows.filter(c=>!remoteIds.has(c.id));
      el('sheetsSummary').textContent=ctx.date+'｜試算表 '+remote.cars.length+' 輛・停用 '+remote.cars.filter(c=>c.status==='停用').length+' 輛｜本機無對應 '+missing.length+' 輛・本機未列於試算表 '+localOnly.length+' 輛\n'+remote.warnings.join('\n');
      const box=el('sheetsUnits');box.replaceChildren();
      if(missing.length){
        const p=document.createElement('p');p.textContent='新增本機車輛前，請指定排組。既有固定名單不會變更。';box.append(p);
        for(const row of missing){
          const label=document.createElement('label'),select=document.createElement('select');
          label.textContent=row.id+' 排組';
          select.append(new Option('請指定',''),...adapter.units().map(n=>new Option(n,n)));
          select.onchange=()=>{units[row.id]=select.value;clearPlan();};
          label.append(select);box.append(label);
        }
      }
      clearPlan();
    }
    async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){message(e.message||'同步未完成');clearPlan();}finally{busy=false;controls();}}
    function plan(direction){
      ensureCurrent();
      if(direction==='push'&&!SheetsBridge.canPush())throw Error('請先取得可寫入授權');
      const plan=direction==='pull'?SheetsBridge.pullPlan(source,local.rows,units):SheetsBridge.pushPlan(source,local.rows);
      proposal={...plan,direction};
      el('sheetsDiff').textContent=(direction==='pull'?'試算表 → 本機':'本機 → 試算表')+'｜'+context.date+'\n'+(plan.diffs.join('\n')||'沒有欄位異動')+(plan.warnings?.length?'\n\n未同步項目：\n'+plan.warnings.join('\n'):'');
      message(plan.diffs.length?'請核對異動，再按確認套用。':'沒有需要儲存的異動。');controls();
    }
    el('openSheets').onclick=()=>{
      if(dialog.open)return;
      resetSource();el('sheetsDate').textContent=adapter.snapshot().date;
      message(SheetsBridge.connected()?'已授權，請讀取指定日期的試算表。':'尚未授權，先確認連接設定。');
      dialog.showModal();controls();
    };
    for(const [key,input] of Object.entries(inputs)) input.addEventListener('change',()=>{
      if(key==='client'||key==='mode'){SheetsBridge.disconnect();authorizedClient='';}
      resetSource();savePrefs();controls();
    });
    el('sheetsLoad').onclick=()=>run(async()=>{await SheetsBridge.loadGIS();gisReady=true;message('授權元件已載入，請點 Google 授權。');});
    el('sheetsAuthorize').onclick=()=>{
      if(busy)return;try{
        readConfig();resetSource();savePrefs();busy=true;controls();
        SheetsBridge.authorize(inputs.client.value,inputs.mode.value==='write',err=>{
          busy=false;
          if(err){authorizedClient='';message(err.message);}else{authorizedClient=inputs.client.value.trim();message('Google 授權成功，請讀取試算表。');}
          controls();
        });
      }catch(e){busy=false;message(e.message);controls();}
    };
    el('sheetsDisconnect').onclick=()=>{SheetsBridge.disconnect();authorizedClient='';resetSource();message('已中斷 Google 授權。');controls();};
    el('sheetsRead').onclick=()=>run(async()=>{
      if(authorizedClient!==inputs.client.value.trim())throw Error('請重新授權');
      const ctx=readConfig(),snap=adapter.snapshot();resetSource();
      const remote=await SheetsBridge.read(ctx);
      if(!sameSnapshot(adapter.snapshot(),snap))throw Error('讀取期間作業日期或本機資料已變更');
      display(remote,snap,ctx);savePrefs();message('讀取完成，尚未修改任何資料。');
    });
    el('sheetsPull').onclick=()=>run(async()=>plan('pull'));
    el('sheetsPush').onclick=()=>run(async()=>plan('push'));
    el('sheetsConfirm').onclick=()=>run(async()=>{
      const p=proposal;if(!p||!p.diffs.length)return;ensureCurrent();
      const fresh=await SheetsBridge.read(context);
      if(JSON.stringify(fresh)!==JSON.stringify(source))throw Error('試算表已異動，請重新讀取並預覽。');
      ensureCurrent();
      if(p.direction==='pull'){
        if(!await adapter.apply(local,p.next))throw Error('本機資料未儲存，請檢查儲存狀態或重新讀取。');
        display(fresh,adapter.snapshot(),context);message('已套用至所選日期，固定名單及其他日期未變更。');
      }else{
        const map=new Map(local.rows.map(c=>[c.id,c]));
        const expected=source.cars.map(r=>{const l=map.get(r.id);return l?{...r,captain:l.captain??'',driver:l.driver??'',task:l.task??'',status:['正常派車','停用'].includes(l.status)?l.status:r.status}:r;});
        try{await SheetsBridge.write(context,p.requests);}catch(e){throw Error('寫入未確認：'+e.message+'。請先重新讀取，勿直接重送。');}
        let verified;
        try{verified=await SheetsBridge.read(context);}catch(e){throw Error('寫入已送出但無法讀回，請重新讀取：'+e.message);}
        if(!SheetsBridge.verify(verified,expected))throw Error('寫入後讀回不一致，請重新讀取並核對。');
        display(verified,adapter.snapshot(),context);message('已寫回試算表並讀回驗證。');
      }
    });
    el('sheetsClose').onclick=()=>{if(!busy)dialog.close();};
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    dialog.addEventListener('close',()=>{resetSource();});
    controls();
  }
  return {bind};
})();
