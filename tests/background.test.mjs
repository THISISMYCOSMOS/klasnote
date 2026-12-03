import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_FORMAT} from '../extension/src/core/pack.js';
import {DEFAULT_SETTINGS,classifySender,safeName,parseSummary,cleanSettings,checkPayload} from '../extension/src/core/policy.js';

const id='0123456789abcdef',ext='klihhclhnhhmldcbnkpampimkjafmbdm',self=`chrome-extension://${ext}/`;
const ui={id:ext,url:self+'confirm.html?id='+id,tab:{id:1}};
let tabCourses={},tabAsks=[];
let nativeLog=[],nativeHandler=null,nativeFail=null,nativeLost=null,downloadState='complete',downloadError=undefined;const downloadListeners=new Set();
let data,nativeCount,downloads,cache,pack,engineCount,nativeDelay=5,downloadFailures=0,panelOpens=[],lectureState='done',enqueueCount=0;
const clone=v=>structuredClone(v);
const summary={overview:'개요',slides:[{s:1,summary:['핵심'],comment:'설명'}],exam:['점검'],corrections:[]};
function reset(){data={settings:{...DEFAULT_SETTINGS,consent:true,asrConsent:true,mode:'ai',provider:'claude'},opened:{[id]:1},statuses:{},metadata:{[id]:{course:'과목',title:'강의'}}};nativeCount=0;downloads=0;cache=null;engineCount=0;pack={prompt:'강의: 테스트',images:[],slideCount:1,estimate:{total:2000}};}
reset();
globalThis.chrome={
  storage:{local:{get:async()=>clone(data),set:async v=>{data={...data,...clone(v)};},remove:async k=>{for(const x of [k].flat())delete data[x];}}},
  runtime:{id:ext,getURL:p=>self+p,lastError:null,onMessage:{addListener(){}},onInstalled:{addListener(){}},
    getContexts:async()=>[{documentUrl:self+'offscreen.html'}],
    sendMessage:async m=>{
      if(m.target!=='offscreen')return;
      engineCount++;
      switch(m.cmd){case 'pauseQueue':return {ok:true};case 'ping':return {ok:true,gpu:true};case 'lecture':return {ok:true,item:{state:lectureState,title:'테스트'}};case 'enqueue':enqueueCount++;return {ok:true,queued:true};case 'getSummary':return {ok:true,item:cache};case 'pack':return {ok:true,...clone(pack)};case 'saveSummary':cache=clone(m.item);return {ok:true};case 'report':return lectureState==='missing'?{ok:false,error:'아직 받아쓰기가 끝나지 않았습니다.'}:m.asText?{ok:true,html:'<html>x</html>',title:'CON'}:{ok:true,url:'blob:'+self+'abc',title:'CON'};case 'remove':removedIds.push(m.contentId);return {ok:true};case 'cancel':engineLog.push('cancel');return engineCancelFail?{ok:false,error:'처리 문서 응답 없음'}:{ok:true,found:true};case 'list':return {ok:true,items:listItems};case 'contentTitle':engineLog.push('title:'+m.contentId);return {ok:true,title:contentTitle};default:throw Error('unexpected engine command '+m.cmd);}
    },
    connectNative(){let onMessage,onDisconnect,timer;return {onMessage:{addListener(fn){onMessage=fn;}},onDisconnect:{addListener(fn){onDisconnect=fn;}},disconnect(){clearTimeout(timer);onDisconnect?.();},postMessage(m){nativeCount++;nativeLog.push(m);if(nativeLost){const lost=nativeLost;setTimeout(()=>{chrome.runtime.lastError={message:lost};onDisconnect?.();chrome.runtime.lastError=null;},1);return;}timer=setTimeout(()=>onMessage(nativeHandler?.(m)??(m.cmd==='groqStatus'?{ok:true,configured:true}:m.cmd==='transcribeGroq'?{ok:true,segments:[]}:m.cmd==='summarize'&&nativeFail?{ok:false,error:nativeFail}:{ok:true,text:JSON.stringify(summary),usage:{input:42}})),nativeDelay);}};},
  },
  downloads:{download:async args=>{assert.match(args.filename,/KLAS요약\/과목\/_CON\.html$/);if(downloadFailures){downloadFailures--;throw Error('download failed');}downloads++;return downloads;},
    search:async q=>[{id:q.id,exists:true,state:downloadState,error:downloadError}],onChanged:{addListener(fn){downloadListeners.add(fn);},removeListener(fn){downloadListeners.delete(fn);}}},
  offscreen:{createDocument:async()=>{},closeDocument:async()=>{}},tabs:{create:async()=>({id:2}),sendMessage:async(tabId,m,o)=>{tabAsks.push([tabId,m.type,o?.frameId]);if(!(tabId in tabCourses))throw Error('no receiver');return {course:tabCourses[tabId]};}}
};
let panelPaths=[],panelCalls=[],removedIds=[],listItems=[],panelSeq=[],engineLog=[],engineCancelFail=false,contentTitle='';
chrome.sidePanel={setPanelBehavior:async()=>{},open:async options=>{panelOpens.push(options);panelSeq.push('open');},setOptions:async options=>{panelPaths.push(options.path);panelCalls.push(options);panelSeq.push('set:'+options.path);}};
const {route,friendlyError,downloadNames,folderNames,setCourseRetry}=await import('../extension/background.js');
setCourseRetry(1);
const send=(type,extra={})=>route({type,...extra},ui);

test('strict sender routes reject external and lookalike pages',()=>{
  assert.equal(classifySender(ui,self,ext),'ui');
  assert.equal(classifySender({...ui,url:self+'sidepanel.html'},self,ext),'ui');
  for(const url of ['https://evil.test/confirm.html','https://klas.kw.ac.kr.evil.test/std/lis/evltn/OnlineCntntsStdPage.do',self+'tools/test.html'])assert.equal(classifySender({...ui,url},self,ext),null);
  assert.equal(classifySender({...ui,id:'other'},self,ext),null);
});
test('KLAS controls open only their own tab side panel without starting processing',async()=>{
  reset();panelOpens=[];
  const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:27}};
  panelSeq=[];await route({type:'openPanel',tabId:999},listSender);
  assert.deepEqual(panelOpens,[{tabId:27}]);assert.deepEqual(panelSeq,['set:sidepanel.html','open']);assert.equal(engineCount,0);assert.equal(nativeCount,0);
  await assert.rejects(route({type:'openPanel'},{...listSender,url:'https://example.com/'}),/발신자/);
  assert.equal(panelOpens.length,1);
});
test('KLAS header exposes only aggregate status and panel opening, never processing or automatic opening',async()=>{
  reset();panelOpens=[];
  const sender={id:ext,url:'https://klas.kw.ac.kr/std/cmn/frame/Frame.do',tab:{id:28},frameId:0};
  data.statuses={a:{state:'running'},b:{state:'awaiting_confirmation'},c:{state:'error'},d:{state:'complete'}};
  const status=await route({type:'getStatus'},sender);
  assert.deepEqual(status,{consent:true,counts:{active:1,ready:1,error:1}});
  assert.equal(panelOpens.length,0);assert.equal(engineCount,0);assert.equal(nativeCount,0);
  for(const type of ['manualSummary','setAuto','registerLectures','saveSettings'])await assert.rejects(route({type,contentId:id,enabled:true},sender),/허용되지/);
  await route({type:'openPanel',tabId:999},sender);assert.deepEqual(panelOpens,[{tabId:28}]);
  assert.equal(classifySender({...sender,frameId:1},self,ext),null);
});
test('manual row and sidebar actions review in the panel without invoking the engine or AI',async()=>{
  reset();panelPaths=[];panelSeq=[];
  const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:27}};
  const row=await route({type:'manualSummary',contentId:id},listSender);assert.equal(row.panel,true);
  // Chrome은 이미 열린 패널을 나중에 바꾼 탭 경로로 옮기지 않는다(E2E 실측). 경로를 먼저 정하고 연다.
  assert.match(panelSeq[0],/^set:confirm\.html\?id=0123456789abcdef&panel=1&tab=27$/);assert.equal(panelSeq[1],'open');
  // 패널 안의 버튼은 경로를 바꾸지 않고, 패널 문서가 직접 이동할 주소를 돌려받는다.
  const pane=await route({type:'openConfirm',contentId:id},{id:ext,url:self+'sidepanel.html'});
  assert.equal(pane.panel,true);assert.equal(pane.url,'confirm.html?id=0123456789abcdef&panel=1');assert.equal(panelPaths.length,1);
  assert.equal(engineCount,0);assert.equal(nativeCount,0);
  // 열지 않은 강의는 거부하고, 미리 바꾼 탭 경로를 목록으로 되돌린다(다음에 패널을 열 때 막힌 확인 화면이 뜨지 않게).
  delete data.opened[id];await assert.rejects(route({type:'manualSummary',contentId:id},listSender),/열어/);assert.equal(panelPaths.at(-1),'sidepanel.html');
  // 탭별 패널로 연 확인 화면은 그 탭의 경로를 목록으로 되돌린다(전역 경로만 바꾸면 탭 경로가 이겨 버튼이 먹지 않았다).
  panelCalls=[];await route({type:'resetPanel',tabId:27},{id:ext,url:self+'confirm.html?id='+id+'&panel=1&tab=27'});assert.deepEqual(panelCalls,[{tabId:27,path:'sidepanel.html'}]);
  panelCalls=[];await route({type:'resetPanel',tabId:'27'},{id:ext,url:self+'confirm.html?id='+id+'&panel=1'});assert.deepEqual(panelCalls,[{path:'sidepanel.html'}]);
});
test('Windows output filenames and settings cannot bypass consent',()=>{
  assert.equal(safeName('../CON'),'.._CON');assert.equal(safeName('CON.txt'),'_CON.txt');assert.equal(safeName('..'),'강의');
  assert.equal(cleanSettings({consent:true}).consent,false);assert.throws(()=>cleanSettings({mode:'remote'}));
  assert.throws(()=>checkPayload({x:'a'.repeat(64*1024*1024)}),/64 MiB/);
});
test('summary parsing handles quoted braces and drops duplicate or malformed slide rows instead of discarding a paid result',()=>{
  assert.equal(parseSummary('```json\n'+JSON.stringify({...summary,overview:'문자 { } " 내용'})+'\n```').slides.length,1);
  const dup=parseSummary(JSON.stringify({...summary,slides:[summary.slides[0],{...summary.slides[0],comment:'중복'},{s:'2',summary:['문자열 번호']},{s:0,summary:[]},{s:3,summary:'한 줄'}]}));
  assert.deepEqual(dup.slides.map(x=>x.s),[1,2,3]);
  assert.notEqual(dup.slides[0].comment,'중복');
  assert.deepEqual(dup.slides[2].summary,['한 줄']);
  assert.throws(()=>parseSummary('요약을 만들 수 없습니다'),/JSON/);
});
test('unopened lecture and missing consent block processing',async()=>{
  reset();delete data.opened[id];await assert.rejects(send('prepareSummary',{contentId:id}),/열어/);assert.equal(engineCount,0);
  reset();data.settings.consent=false;await assert.rejects(send('prepareSummary',{contentId:id}),/안내/);assert.equal(nativeCount,0);
});
test('forged player ID cannot grant opened permission',async()=>{
  reset();delete data.opened[id];await assert.rejects(route({type:'lectureOpened',contentId:id},{id:ext,url:'https://kwcommons.kw.ac.kr/em/aaaaaaaaaaaaaaaa',tab:{id:3}}),/다릅니다/);assert.equal(data.opened[id],undefined);
});
test('a lecture opened from a notice link gets its title from the lecture server, and the KLAS list still wins',async()=>{
  // 공지 링크로 연 강의는 KLAS 목록 정보가 없어 패널에 '강의 <ID>'로 보였다.
  const nid='feedfacefeedface',player={id:ext,url:'https://kwcommons.kw.ac.kr/em/'+nid,tab:{id:5}};
  reset();engineLog=[];contentTitle='3주차 1차시 공지에서 연 강의';
  await route({type:'lectureOpened',contentId:nid},player);
  await new Promise(r=>setTimeout(r,20));
  assert.equal(data.metadata[nid].title,'3주차 1차시 공지에서 연 강의');assert.equal(data.metadata[nid].course,'');assert.ok(data.opened[nid]);
  assert.deepEqual(engineLog,['title:'+nid]);
  // 목록에서 이미 이름을 받은 강의는 서버에 묻지 않는다.
  engineLog=[];await route({type:'lectureOpened',contentId:id},{...player,url:'https://kwcommons.kw.ac.kr/em/'+id});
  await new Promise(r=>setTimeout(r,20));assert.deepEqual(engineLog,[]);assert.equal(data.metadata[id].title,'강의');
  // 나중에 KLAS 목록을 열면 목록 정보(과목·주차)로 바뀐다.
  await route({type:'registerLectures',items:[{contentId:nid,title:'3주차 1차시 목록 제목',course:'운영체제',week:3,prog:10}]},{id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:6}});
  assert.equal(data.metadata[nid].title,'3주차 1차시 목록 제목');assert.equal(data.metadata[nid].course,'운영체제');
  // 서버가 제목을 주지 못하면 다시 졸라대지 않는다(한 번만 시도).
  const other='0badc0de0badc0de';reset();engineLog=[];contentTitle='';
  await route({type:'lectureOpened',contentId:other},{...player,url:'https://kwcommons.kw.ac.kr/em/'+other});
  await new Promise(r=>setTimeout(r,20));assert.equal(data.metadata[other],undefined);assert.equal(engineLog.length,1);
});
test('a lecture opened from a notice link takes its course from the KLAS page that opened it',async()=>{
  const nid='c0c0c0c0feed0001',url='https://kwcommons.kw.ac.kr/em/'+nid,wait=()=>new Promise(r=>setTimeout(r,20));
  try{
    // 같은 탭의 KLAS 화면이 과목을 알려 준다.
    reset();contentTitle='공지 강의';tabCourses={7:'운영체제(예시)'};tabAsks=[];
    await route({type:'lectureOpened',contentId:nid},{id:ext,url,tab:{id:7}});await wait();
    assert.equal(data.metadata[nid].course,'운영체제(예시)');assert.deepEqual(tabAsks,[[7,'course',0]]);
    // 새 창으로 열린 강의는 그 창을 띄운 KLAS 탭에 묻는다.
    reset();tabCourses={3:'자료구조(예시)'};tabAsks=[];
    await route({type:'lectureOpened',contentId:'c0c0c0c0feed0002'},{id:ext,url:'https://kwcommons.kw.ac.kr/em/c0c0c0c0feed0002',tab:{id:8,openerTabId:3}});await wait();
    assert.equal(data.metadata['c0c0c0c0feed0002'].course,'자료구조(예시)');
    // 목록에서 과목을 받은 강의는 묻지도 바꾸지도 않는다.
    const listed='c0c0c0c0feed0004';reset();data.metadata[listed]={course:'과목',title:'목록 강의'};tabCourses={9:'다른 과목'};tabAsks=[];
    await route({type:'lectureOpened',contentId:listed},{id:ext,url:'https://kwcommons.kw.ac.kr/em/'+listed,tab:{id:9}});await wait();
    assert.equal(data.metadata[listed].course,'과목');assert.deepEqual(tabAsks,[]);
    // 과목을 알 수 없으면 비워 둔다(과목 미지정 폴더).
    reset();tabCourses={10:''};
    await route({type:'lectureOpened',contentId:'c0c0c0c0feed0003'},{id:ext,url:'https://kwcommons.kw.ac.kr/em/c0c0c0c0feed0003',tab:{id:10}});await wait();
    assert.equal(data.metadata['c0c0c0c0feed0003']?.course??'','');
  }finally{tabCourses={};}
});
test('report note action uses completed saved transcription without ASR or automatic AI',async()=>{
  reset();lectureState='done';enqueueCount=0;
  const ready=await send('prepareNote',{contentId:id});
  assert.equal(ready.local,false);assert.equal(enqueueCount,0);assert.equal(nativeCount,0);assert.equal(downloads,0);
  await send('summarize',{contentId:id,requestId:ready.requestId});assert.equal(nativeCount,1);assert.equal(downloads,1);
  reset();lectureState='paused';enqueueCount=0;
  await assert.rejects(send('prepareNote',{contentId:id}),/저장된 받아쓰기/);
  assert.equal(enqueueCount,0);assert.equal(nativeCount,0);assert.equal(downloads,0);
  lectureState='done';data.settings.mode='local';engineCount=0;
  await assert.rejects(send('prepareNote',{contentId:id}),/AI 모드/);
  assert.equal(engineCount,0);assert.equal(nativeCount,0);assert.equal(downloads,0);
  data.settings.mode='ai';data.settings.consent=false;
  await assert.rejects(send('prepareNote',{contentId:id}),/안내/);
});
test('preparing estimate never invokes AI; concurrent/replayed confirmation charges once',async()=>{
  reset();const ready=await send('prepareSummary',{contentId:id});assert.equal(nativeCount,0);
  const results=await Promise.allSettled([send('summarize',{contentId:id,requestId:ready.requestId}),send('summarize',{contentId:id,requestId:ready.requestId})]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(nativeCount,1);assert.equal(downloads,1);
  await assert.rejects(send('summarize',{contentId:id,requestId:ready.requestId}),/만료/);assert.equal(nativeCount,1);
});
test('cache and local mode use no AI; local report does not attach cached AI',async()=>{
  reset();cache={provider:'claude',summary,summaryFormat:SUMMARY_FORMAT,aiLabel:'Claude'};let r=await send('prepareSummary',{contentId:id});assert.equal(r.cached,true);await send('summarize',{contentId:id,requestId:r.requestId});assert.equal(nativeCount,0);
  data.settings.mode='local';r=await send('prepareSummary',{contentId:id});assert.equal(r.local,true);await send('summarize',{contentId:id,requestId:r.requestId});assert.equal(nativeCount,0);
});

test('old slide summaries require a new explicit confirmation; new lecture notes reuse the cache',async()=>{
  reset();cache={provider:'claude',summary,aiLabel:'Claude'};
  const oldCache=cache;
  const ready=await send('prepareNote',{contentId:id});
  assert.equal(ready.cached,false);assert.equal(ready.outdatedSummary,true);
  assert.equal(cache,oldCache);assert.equal(nativeCount,0);assert.equal(downloads,0);
  await send('summarize',{contentId:id,requestId:ready.requestId});
  assert.equal(nativeCount,1);assert.equal(cache.summaryFormat,SUMMARY_FORMAT);assert.deepEqual(cache.summary.slides,[]);
  const again=await send('prepareNote',{contentId:id});assert.equal(again.cached,true);assert.equal(again.outdatedSummary,false);
  await send('summarize',{contentId:id,requestId:again.requestId});assert.equal(nativeCount,1);
});
test('changed settings or payload invalidate confirmation without AI',async()=>{
  reset();let r=await send('prepareSummary',{contentId:id});data.settings.preset='save';await assert.rejects(send('summarize',{contentId:id,requestId:r.requestId}),/변경/);assert.equal(nativeCount,0);
  reset();r=await send('prepareSummary',{contentId:id});pack.prompt+=' modified';await assert.rejects(send('summarize',{contentId:id,requestId:r.requestId}),/내용이 변경/);assert.equal(nativeCount,0);
});
test('cancel disconnects active native request and permits a later explicit retry',async()=>{
  reset();nativeDelay=1000;const r=await send('prepareSummary',{contentId:id});const pending=send('summarize',{contentId:id,requestId:r.requestId});
  const rejected=assert.rejects(pending,/중지/);
  while(nativeCount===0)await new Promise(resolve=>setTimeout(resolve,1));
  await send('cancel',{contentId:id});await rejected;assert.equal(cache,null);assert.equal(downloads,0);
  nativeDelay=5;const retry=await send('prepareSummary',{contentId:id});await send('summarize',{contentId:id,requestId:retry.requestId});assert.equal(cache.provider,'claude');assert.equal(nativeCount,2);
});
test('AI success plus download failure retries cache without charging and fills ready fields',async()=>{
  reset();downloadFailures=1;const ready=await send('prepareSummary',{contentId:id,force:true});await assert.rejects(send('summarize',{contentId:id,requestId:ready.requestId}),/download failed/);
  assert.equal(cache.provider,'claude');const retry=await send('prepareSummary',{contentId:id,force:false});assert.equal(retry.cached,true);assert.equal(retry.provider,'claude');assert.equal(retry.title,'테스트');assert.equal(retry.estimate.total,0);
  await send('download',{contentId:id});assert.equal(nativeCount,1);assert.equal(downloads,1);
});
test('transcription completion never creates a note or calls AI before explicit selection',async()=>{
  const engineSender={id:ext,url:self+'offscreen.html'};
  for(const mode of ['local','ai'])for(const auto of [false,true]){
    reset();data.settings.mode=mode;data.settings.confirmBeforeSend=false;
    data.statuses[id]={intent:{auto,force:false,settingsKey:JSON.stringify([mode,'claude',data.settings.claudeModel,data.settings.codexModel,'standard',false])}};
    await route({type:'status',contentId:id,patch:{state:'done'}},engineSender);await new Promise(r=>setTimeout(r,15));
    assert.equal(downloads,0);assert.equal(nativeCount,0);assert.equal(data.statuses[id].ticket,null);assert.equal(data.statuses[id].state,'done');
  }
  reset();data.settings.mode='local';const selected=await send('prepareSummary',{contentId:id});
  await send('summarize',{contentId:id,requestId:selected.requestId});assert.equal(downloads,1);assert.equal(nativeCount,0);
});

test('confirm page polling never restarts processing, so a cancel is not undone',async()=>{
  reset();lectureState='running';enqueueCount=0;data.statuses[id]={state:'paused'};
  const polled=await send('prepareSummary',{contentId:id,poll:true});
  assert.equal(polled.pending,true);assert.equal(polled.state,'paused');assert.equal(enqueueCount,0);
  const first=await send('prepareSummary',{contentId:id});
  assert.equal(first.pending,true);assert.equal(enqueueCount,1);
  lectureState='done';
});

test('a lecture with KLAS progress counts as opened, one without progress does not',async()=>{
  reset();delete data.opened[id];const other='fedcba9876543210';
  const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:5}};
  await route({type:'registerLectures',items:[{contentId:id,title:'들은 강의',prog:100},{contentId:other,title:'안 들은 강의',prog:0}]},listSender);
  assert.ok(data.opened[id]);assert.equal(data.opened[other],undefined);
});

test('"지금 요약" on an unprocessed lecture starts processing without opening the confirm screen',async()=>{
  reset();enqueueCount=0;panelOpens=[];panelPaths=[];
  const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:9}};
  const r=await route({type:'startProcessing',contentId:id},listSender);
  assert.equal(r.pending,true);assert.equal(enqueueCount,1);assert.equal(panelOpens.length,0);assert.equal(panelPaths.length,0);
  data.statuses[id]={state:'running'};
  await route({type:'startProcessing',contentId:id},listSender);
  assert.equal(enqueueCount,1,'already running: no second enqueue');
  reset();data.settings.consent=false;await assert.rejects(route({type:'startProcessing',contentId:id},listSender),/안내/);
});

test('Codex model setting is validated and used for Codex requests only',()=>{
  assert.equal(cleanSettings({codexModel:'gpt-5.6-luna'}).codexModel,'gpt-5.6-luna');
  assert.equal(cleanSettings({}).codexModel,'gpt-6-sol');
  assert.throws(()=>cleanSettings({codexModel:'evil; calc'}),/codexModel/);
  assert.throws(()=>cleanSettings({codexModel:'../x'}),/codexModel/);
});

test('legacy consent never grants external audio consent and strips the local model',()=>{
 const migrated=cleanSettings({},{...DEFAULT_SETTINGS,consent:true,asrModel:'small'});
 assert.equal(migrated.asrConsent,false);assert.equal(Object.hasOwn(migrated,'asrModel'),false);
});
test('a missing or outdated connection program is explained in Korean with where to get it',async()=>{
  const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:9}},options={id:ext,url:self+'options.html'};
  try{
    reset();enqueueCount=0;nativeLost='Specified native messaging host not found.';
    await assert.rejects(route({type:'startProcessing',contentId:id},listSender),e=>e.code==='NATIVE_MISSING'&&/설치되어 있지 않아요.*thisismycosmos\.github\.io\/klasnote.*install/.test(e.message));
    assert.equal(enqueueCount,0);
    nativeLost='Access to the specified native messaging host is forbidden.';
    await assert.rejects(route({type:'groqStatus'},options),e=>e.code==='NATIVE_FORBIDDEN'&&/옛 버전.*install을 다시 실행/.test(e.message));
    nativeLost='Native host has exited.';
    await assert.rejects(route({type:'groqStatus'},options),e=>e.message==='Native host has exited.');
  }finally{nativeLost=null;}
});
test('Groq keys are available only through options, never KLAS or other extension views',async()=>{
 reset();const before=nativeCount;
 for(const sender of [ui,{id:ext,url:self+'sidepanel.html'},{id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:1}},{id:ext,url:self+'offscreen.html'}]){
  for(const type of ['groqStatus','saveGroqKey','removeGroqKey','testGroq'])await assert.rejects(route({type,apiKey:'fixture-key'},sender));
 }
 assert.equal(nativeCount,before);assert.equal(JSON.stringify(data).includes('fixture-key'),false);
 await route({type:'groqStatus'},{id:ext,url:self+'options.html'});assert.equal(nativeCount,before+1);
});
test('audio consent is required for initial enqueue and every native chunk',async()=>{
 reset();data.settings.asrConsent=false;const before=nativeCount;
 await assert.rejects(send('startProcessing',{contentId:id}),/Groq.*동의/);
 await assert.rejects(route({type:'transcribeAudio',contentId:id},{id:ext,url:self+'offscreen.html'}),/동의/);
 assert.equal(nativeCount,before);
});
test('cancellation during storage permission check never starts a late remote request',async()=>{
 reset();const original=chrome.storage.local.get;let release;
 chrome.storage.local.get=()=>new Promise(r=>{release=()=>r(clone(data));});
 const engineSender={id:ext,url:self+'offscreen.html'};
 const pending=route({type:'transcribeAudio',contentId:id,audioB64:'fixture',offset:0,duration:1},engineSender);
 const rejected=assert.rejects(pending,{name:'AbortError'});
 await route({type:'cancelAudio',contentId:id},engineSender);release();await rejected;
 assert.equal(nativeCount,0);chrome.storage.local.get=original;
});
test('stopping a transcription tells the engine first, so the lecture pauses instead of turning into an error',async()=>{
 // E2E 실측: Groq 요청을 먼저 끊으면 처리 문서가 그 실패를 일반 오류로 받아 강의가 '오류'가 됐다.
 reset();nativeDelay=1000;engineLog=[];
 const engineSender={id:ext,url:self+'offscreen.html'};
 const pending=route({type:'transcribeAudio',contentId:id,audioB64:'fixture',offset:0,duration:1},engineSender);
 const failure=pending.then(()=>null,e=>{engineLog.push('aborted');return e;});
 while(nativeCount===0)await new Promise(r=>setTimeout(r,1));
 await send('cancel',{contentId:id});const e=await failure;
 assert.deepEqual(engineLog,['cancel','aborted']);
 assert.equal(e.code,'ABORTED');assert.notEqual(data.statuses[id]?.state,'error');
 nativeDelay=5;
});
test('with "ask where to save" on, HTML 받기 is not called saved until Chrome finishes it',async()=>{
 // E2E 실측: 저장 창이 열려 있는데도 '저장했어요'와 'HTML 저장됨'이 떴다.
 reset();data.statuses[id]={state:'done'};downloadState='in_progress';
 try{
  const r=await send('download',{contentId:id});
  assert.equal(r.pending,true);assert.notEqual(data.statuses[id].rawSaved,true);assert.equal(data.statuses[id].rawPending,r.downloadId);
  for(const fn of [...downloadListeners])fn({id:r.downloadId,state:{current:'complete'}});
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(data.statuses[id].rawSaved,true);assert.equal(data.statuses[id].rawPending,null);
  // 저장 창을 닫으면 저장하지 않았다고 알리고 '확인 필요'에 남긴다.
  data.statuses[id]={state:'done'};downloadState='interrupted';downloadError='USER_CANCELED';
  await assert.rejects(send('download',{contentId:id}),/저장을 취소했어요/);
  assert.notEqual(data.statuses[id].rawSaved,true);assert.equal(data.statuses[id].downloadId,undefined);
  downloadError='FILE_NO_SPACE';
  await assert.rejects(send('download',{contentId:id}),/저장하지 못했어요 \(FILE_NO_SPACE\)/);
 }finally{downloadState='complete';downloadError=undefined;}
});
test('stop still cuts the Groq request when the engine does not answer',async()=>{
 reset();nativeDelay=1000;engineCancelFail=true;
 const engineSender={id:ext,url:self+'offscreen.html'};
 const failure=route({type:'transcribeAudio',contentId:id,audioB64:'fixture',offset:0,duration:1},engineSender).then(()=>null,e=>e);
 while(nativeCount===0)await new Promise(r=>setTimeout(r,1));
 await assert.rejects(send('cancel',{contentId:id}),/응답 없음/);
 assert.equal((await failure)?.code,'ABORTED');
 engineCancelFail=false;nativeDelay=5;
});
test('the KLAS list can save a raw HTML once transcription is done, without an AI summary',async()=>{
 reset();
 const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:11}};
 data.statuses[id]={state:'running'};
 await assert.rejects(route({type:'download',contentId:id},listSender),/받아쓰기가 끝난/);
 for(const state of ['done','awaiting_confirmation','complete']){
  data.statuses[id]={state};const before=downloads;
  await route({type:'download',contentId:id},listSender);
  assert.equal(downloads,before+1,state);assert.equal(data.statuses[id].state,state,'saving raw HTML keeps the summary flow open');
 }
 assert.equal(nativeCount,0,'no AI call');
});

test('an outdated Claude Code error is explained in Korean and the raw HTML stays downloadable',async()=>{
 // Exact CLI message seen on 2026-10-05 with Claude Code 2.1.258 and claude-opus-5-5.
 const cli='claude 오류: API Error: 400 Claude Code 2.1.258 does not support this model; version 2.1.280 or newer is required. Run "claude update", or update the Claude desktop app, then try again.';
 assert.match(friendlyError(cli),/^Claude Code가 오래되어 .*claude update를 실행한 뒤 다시 시도하세요\. \(원문: claude 오류/);
 assert.equal(friendlyError('다른 오류'),'다른 오류');
 reset();lectureState='done';nativeFail=cli;
 try{
  const ready=await send('prepareNote',{contentId:id});
  // 확인 화면은 거부 메시지를 그대로 보여 준다. 목록과 같은 한국어 안내여야 한다.
  await assert.rejects(send('summarize',{contentId:id,requestId:ready.requestId}),/^Error: Claude Code가 오래되어/);
 }finally{nativeFail=null;}
 assert.equal(data.statuses[id].state,'error');assert.equal(data.statuses[id].transcribed,true);
 assert.match(data.statuses[id].error,/claude update/);
 const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:12}};
 const before=downloads;await route({type:'download',contentId:id},listSender);assert.equal(downloads,before+1);
});
test('the engine status marks transcription done and clears the mark when transcription runs again',async()=>{
 reset();const engineSender={id:ext,url:self+'offscreen.html'};
 await route({type:'status',contentId:id,patch:{state:'running',progress:0.5}},engineSender);assert.equal(data.statuses[id].transcribed,false);
 await route({type:'status',contentId:id,patch:{state:'done'}},engineSender);await new Promise(r=>setTimeout(r,15));
 assert.equal(data.statuses[id].transcribed,true);
 data.statuses[id]={...data.statuses[id],state:'error'};
 const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:13}};
 await route({type:'download',contentId:id},listSender);
 await route({type:'status',contentId:id,patch:{state:'running'}},engineSender);
 data.statuses[id]={...data.statuses[id],state:'error'};
 await assert.rejects(route({type:'download',contentId:id},listSender),/받아쓰기가 끝난/);
});

test('a completed status without a stored transcript explains the fix and reopens processing',async()=>{
 // Seen 2026-10-05: lectures marked complete in the list had no transcript in this Chrome's IndexedDB.
 reset();lectureState='missing';
 const listSender={id:ext,url:'https://klas.kw.ac.kr/std/lis/evltn/OnlineCntntsStdPage.do',tab:{id:14}};
 data.statuses[id]={state:'complete',step:'HTML 저장 완료'};
 try{await assert.rejects(route({type:'download',contentId:id},listSender),/저장된 받아쓰기가 없습니다.*지금 요약/);}
 finally{lectureState='done';}
 assert.equal(data.statuses[id].state,'paused');assert.equal(data.statuses[id].transcribed,false);assert.equal(downloads,0);
});

test('a rejected summary ticket does not mark the lecture as transcribed',async()=>{
 // Independent review: an expired or stale confirm click must not offer a raw HTML download by itself.
 reset();data.statuses[id]={state:'running',transcribed:false};
 await assert.rejects(send('summarize',{contentId:id,requestId:'stale'}),/만료/);
 assert.equal(data.statuses[id].state,'error');assert.equal(data.statuses[id].transcribed,false);
});

test('queue timing, the toolbar badge and "open folder" follow the lecture status',async()=>{
 reset();
 const badge=[],shown=[];let exists=true;
 chrome.action={setBadgeText:async o=>{badge.push(o.text);},setBadgeBackgroundColor:async()=>{},setTitle:async()=>{}};
 const {search:baseSearch,show:baseShow}=chrome.downloads;
 chrome.downloads.search=async q=>[{id:q.id,exists,state:'complete'}];chrome.downloads.show=d=>{shown.push(d);};
 const engineSender={id:ext,url:self+'offscreen.html'};
 try{
  await route({type:'status',contentId:id,patch:{state:'queued'}},engineSender);
  const queuedAt=data.statuses[id].queuedAt;assert.ok(Number.isFinite(queuedAt));
  await route({type:'status',contentId:id,patch:{state:'running',progress:0.2}},engineSender);
  const started=data.statuses[id].runStartedAt;assert.ok(Number.isFinite(started));assert.equal(data.statuses[id].runStartProgress,0.2);
  await route({type:'status',contentId:id,patch:{state:'running',progress:0.5}},engineSender);
  assert.equal(data.statuses[id].runStartedAt,started);assert.equal(data.statuses[id].runStartProgress,0.2);// 같은 처리 중에는 시작점을 유지
  await route({type:'status',contentId:id,patch:{state:'done'}},engineSender);
  assert.equal(badge.at(-1),'1');
  await send('download',{contentId:id});
  assert.equal(data.statuses[id].rawSaved,true);assert.equal(badge.at(-1),'');
  const downloadId=data.statuses[id].downloadId;assert.ok(Number.isInteger(downloadId));
  await send('showDownload',{contentId:id});assert.deepEqual(shown,[downloadId]);
  exists=false;await assert.rejects(send('showDownload',{contentId:id}),/파일을 찾지 못했어요/);assert.deepEqual(shown,[downloadId]);
 }finally{delete chrome.action;chrome.downloads.search=baseSearch;if(baseShow)chrome.downloads.show=baseShow;else delete chrome.downloads.show;}
});

test('deleting removes the record and hides the lecture; delete all skips lectures being processed',async()=>{
 // 사용자 요청: 삭제하면 '지금 요약'으로 돌아가지 말고 목록에서 사라져야 한다. 열람 기록(opened)은 요약 허용 조건이라 남긴다.
 reset();removedIds=[];const b='fedcba9876543210',c='0123456789abcdee';
 data.statuses[id]={state:'complete',auto:true};data.opened[b]=1;data.statuses[c]={state:'running'};data.opened[c]=1;listItems=[{contentId:b}];
 await send('deleteLecture',{contentId:id});
 assert.equal(data.statuses[id],undefined);assert.ok(data.dismissed[id]);assert.ok(data.opened[id]);assert.deepEqual(removedIds,[id]);
 const r=await send('deleteAll');
 assert.equal(r.skipped,1);assert.equal(r.removed,1);assert.equal(data.statuses[c].state,'running');assert.equal(data.dismissed[c],undefined);
 assert.ok(data.dismissed[b]);assert.ok(removedIds.includes(b));
 const st=await send('getState');assert.ok(st.dismissed[id]&&st.dismissed[b]);
});

test('a download path Chrome rejects falls back to a plain name instead of showing "Invalid filename"',async()=>{
 // E2E 실측: OS가 한글 폴더 이름을 못 쓰는 설정에서 chrome.downloads가 'Invalid filename'을 던졌고 그 영어 문구가 학생에게 그대로 보였다.
 reset();data.settings.mode='local';data.statuses[id]={state:'done',transcribed:true};data.metadata[id].week=3;
 const original=chrome.downloads.download,names=[];let rejectAll=false;
 chrome.downloads.download=async args=>{names.push(args.filename);if(rejectAll||args.filename.startsWith('KLAS요약/'))throw Error('Invalid filename');return 77;};
 try{
  const r=await send('download',{contentId:id});
  assert.equal(r.downloadId,77);assert.deepEqual(names,['KLAS요약/과목/3주차__CON.html',`klasnote-3w_${id}.html`]);
  assert.equal(data.statuses[id].downloadId,77);
  names.length=0;rejectAll=true;
  await assert.rejects(send('download',{contentId:id}),e=>/파일 이름을 만들지 못했어요/.test(e.message)&&!/Invalid filename/.test(e.message));
  assert.equal(names.length,2);
 }finally{chrome.downloads.download=original;}
});

test('file names do not repeat the week when the KLAS title already starts with it',()=>{
 assert.deepEqual(downloadNames({course:'운영체제',week:4},'4주차 1차시 메모리 관리',id),['KLAS요약/운영체제/4주차 1차시 메모리 관리.html',`klasnote-4w_${id}.html`]);
 assert.equal(downloadNames({course:'운영체제',week:4},'메모리 관리',id)[0],'KLAS요약/운영체제/4주차_메모리 관리.html');
 // 14주차 강의 제목이 '1'로 시작해도 1주차로 착각하지 않는다.
 assert.equal(downloadNames({course:'과목',week:1},'14주차 복습',id)[0],'KLAS요약/과목/1주차_14주차 복습.html');
 assert.deepEqual(downloadNames({},'제목',id),['KLAS요약/과목 미지정/제목.html',`klasnote-${id}.html`]);
});
test('a save folder chosen in settings is written by the native host, and 폴더 열기 shows it there',async()=>{
  reset();nativeLog=[];const opt={id:ext,url:self+'options.html'},file='/home/me/수업/과목/_CON.html';
  nativeHandler=m=>m.cmd==='pickSaveDir'?{ok:true,dir:'/home/me/수업',exists:true,cancelled:false}:m.cmd==='saveHtml'?{ok:true,path:file}:m.cmd==='revealSaved'?{ok:true}:m.cmd==='clearSaveDir'?{ok:true,dir:null,exists:false}:null;
  try{
    // 폴더는 설정 화면에서만 바꾼다(확인 화면·목록에서 온 요청은 거부).
    await assert.rejects(route({type:'pickSaveDir'},ui),/설정 화면/);assert.equal(nativeLog.length,0);
    assert.deepEqual(await route({type:'pickSaveDir'},opt),{dir:'/home/me/수업',exists:true,cancelled:false});
    assert.equal(data.saveDir,'/home/me/수업');
    data.statuses[id]={state:'done',transcribed:true,downloadId:7};
    const r=await send('download',{contentId:id});
    assert.equal(r.savedPath,file);assert.equal(r.pending,false);assert.equal(downloads,0,'Chrome 다운로드를 쓰지 않는다');
    // 확장은 과목 폴더와 파일 이름만 보낸다(경로는 호스트가 정한다).
    const save=nativeLog.find(m=>m.cmd==='saveHtml');
    assert.deepEqual(Object.keys(save).sort(),['cmd','folder','html','name']);
    assert.deepEqual([save.folder,save.name,save.html],['과목','_CON','<html>x</html>']);
    assert.equal(data.statuses[id].savedPath,file);assert.equal(data.statuses[id].downloadId,null);assert.equal(data.statuses[id].rawSaved,true);
    await send('showDownload',{contentId:id});assert.deepEqual(nativeLog.at(-1),{cmd:'revealSaved',path:file});
    // 기본 위치로 돌리면 다시 Chrome 다운로드(다운로드 폴더 › KLAS요약)로 받고, 폴더 열기도 그 파일을 가리킨다.
    await route({type:'clearSaveDir'},opt);assert.equal(data.saveDir,undefined);
    const d=await send('download',{contentId:id});assert.equal(downloads,1);assert.equal(d.savedPath,undefined);
    assert.equal(data.statuses[id].savedPath,null);assert.equal(data.statuses[id].downloadId,1);
  }finally{nativeHandler=null;}
});
test('a missing or unwritable save folder never silently loses the HTML',async()=>{
  reset();nativeLog=[];data.saveDir='/gone';data.statuses[id]={state:'done',transcribed:true};
  // 폴더가 지워졌으면 이유와 할 일을 알리고, 다운로드로 몰래 바꾸지 않는다.
  nativeHandler=m=>m.cmd==='saveHtml'?{ok:false,code:'SAVE_DIR_GONE',error:'설정한 저장 폴더를 찾지 못했어요 (/gone).'}:null;
  try{
    await assert.rejects(send('download',{contentId:id}),/찾지 못했어요/);assert.equal(downloads,0);assert.equal(data.statuses[id].rawSaved,undefined);
    // AI 요약 뒤 저장이 실패해도 요약은 남고, 단계 문구가 저장 폴더 문제를 알려 준다.
    const ready=await send('prepareNote',{contentId:id});const r=await send('summarize',{contentId:id,requestId:ready.requestId});
    assert.match(r.error,/찾지 못했어요/);assert.equal(data.statuses[id].state,'complete');assert.match(data.statuses[id].step,/저장 폴더에 쓰지 못했어요/);assert.ok(cache);
    // 연결 프로그램에 저장 폴더 설정이 없으면(설정 파일이 지워짐) 기본 위치로 받고 사본을 지운다.
    nativeHandler=m=>m.cmd==='saveHtml'?{ok:false,code:'SAVE_DIR_MISSING',error:'저장 폴더가 정해져 있지 않아요.'}:null;
    const before=downloads;const d=await send('download',{contentId:id});assert.equal(downloads,before+1);assert.equal(d.pending,false);assert.equal(data.saveDir,undefined);
    // 옛 연결 프로그램은 저장 위치 명령을 모른다: install을 다시 하라고 안내한다.
    nativeHandler=()=>({ok:false,error:'알 수 없는 명령'});
    await assert.rejects(route({type:'saveDirStatus'},{id:ext,url:self+'options.html'}),/install을 다시/);
  }finally{nativeHandler=null;}
});
test('save folder names are one level each: course folder and file name only',()=>{
  assert.deepEqual(folderNames({course:'운영체제',week:4},'메모리 관리'),{folder:'운영체제',name:'4주차_메모리 관리'});
  assert.deepEqual(folderNames({course:'../..'},'a/b'),{folder:'.._',name:'a_b'});
});
