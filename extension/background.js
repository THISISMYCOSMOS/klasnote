import {DEFAULT_SETTINGS,validId,cleanSettings,cleanMeta,safeName,classifySender,parseSummary,checkPayload,hostUpdateHint,nativeDisconnectError} from './src/core/policy.js';
import * as store from './src/core/store.js';
import {SUMMARY_FORMAT} from './src/core/pack.js';

const SELF=chrome.runtime.getURL('');
const HOST='com.klas_summarizer.host';
let storageTail=Promise.resolve(), engineCreation=null;
const active=new Set(), deleted=new Set();
const nativeJobs=new Map(),asrJobs=new Map();
const lastOpened=new Map(); // 강의 열림 이벤트 중복 방지(두 플레이어 프레임·빠른 재열기)
// dismissed: 사용자가 기록을 삭제해 패널 목록에서 뺀 강의. 열람 기록(opened)은 요약 허용 조건이라 그대로 둔다.
async function state(){const s=await chrome.storage.local.get(['settings','statuses','opened','metadata','dismissed']);return {settings:cleanSettings({},s.settings),statuses:s.statuses??{},opened:s.opened??{},metadata:s.metadata??{},dismissed:s.dismissed??{}};}
function mutate(fn){const p=storageTail.then(async()=>{const s=await state();await fn(s);await chrome.storage.local.set(s);updateBadge(s);chrome.runtime.sendMessage({target:'ui',type:'stateChanged'}).catch(()=>{});return s;});storageTail=p.catch(()=>{});return p;}
// 확장 아이콘에 '확인 필요' 강의 수를 띄운다. KLAS 화면을 보고 있지 않아도 처리가 끝난 걸 알 수 있다.
function updateBadge(s){
  if(!chrome.action?.setBadgeText)return;
  const n=Object.values(s.statuses).filter(st=>needsReview(st)).length;
  chrome.action.setBadgeText({text:n?String(Math.min(n,99)):''}).catch(()=>{});
  chrome.action.setBadgeBackgroundColor?.({color:'#8b1d3f'})?.catch?.(()=>{});
  chrome.action.setTitle?.({title:n?`klasnote · 확인 필요 ${n}개`:'klasnote 패널 열기'})?.catch?.(()=>{});
}
// 받아쓰기 대기열의 실제 순서(처리 중 → 대기). 화면에 '대기 2번째'를 보여 주는 데 쓴다.
async function queueOrder(){
  const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});
  if(!contexts.length)return [];
  try{const r=await rawEngine('jobs');return [r.running,...(r.queued||[])].filter(Boolean);}catch{return [];}
}
async function patch(id,p){await mutate(s=>{s.statuses[id]={...s.statuses[id],...p,updatedAt:Date.now()};});}
function requiredId(id){if(!validId(id))throw new Error('올바르지 않은 강의 ID');return id.toLowerCase();}
async function allowed(id){const s=await state();if(!s.settings.consent)throw new Error('먼저 데이터 처리 안내를 확인하세요.');if(!s.opened[id])throw new Error('이 강의를 한 번 열어 본 뒤 사용할 수 있습니다.');return s;}

export function nativeCall(message,{signal}={}){
  checkPayload(message);
  return new Promise((resolve,reject)=>{
    let port,settled=false;
    const abort=()=>finish(Object.assign(new Error('사용자가 요청을 중지했습니다. 이미 사용한 사용량은 취소되지 않습니다.'),{name:'AbortError',code:'ABORTED'}));
    const finish=(err,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);try{port?.disconnect();}catch{}err?reject(err):resolve(value);};
    const timer=setTimeout(()=>finish(Object.assign(new Error('연결 시간이 초과되었습니다.'),{code:'NATIVE_TIMEOUT'})),12*60*1000);
    try{
      if(signal?.aborted){abort();return;}
      signal?.addEventListener('abort',abort,{once:true});
      port=chrome.runtime.connectNative(HOST);
      port.onMessage.addListener(response=>response?.ok?finish(null,response):finish(Object.assign(new Error(response?.error||'네이티브 호스트 오류'),{code:response?.code,retryAt:response?.retryAt,hostVersion:response?.hostVersion})));
      port.onDisconnect.addListener(()=>{finish(nativeDisconnectError(chrome.runtime.lastError?.message));});
      port.postMessage(message);
    }catch(e){finish(e);}
  });
}
async function rawEngine(cmd,data={}){const r=await chrome.runtime.sendMessage({target:'offscreen',cmd,...data});if(!r?.ok)throw new Error(r?.error||'로컬 처리 문서가 응답하지 않습니다.');return r;}
async function pingEngine(){for(let i=0;i<30;i++){try{return await rawEngine('ping');}catch{await new Promise(r=>setTimeout(r,100));}}throw new Error('로컬 처리 문서를 시작할 수 없습니다.');}
async function ensureEngine(){
  if(engineCreation)return engineCreation;
  engineCreation=(async()=>{
    const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});
    if(!contexts.length)await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['BLOBS','DOM_PARSER'],justification:'강의 XML 파싱, 압축 음성 구간 및 슬라이드 Blob 생성'});
    await pingEngine();
  })().finally(()=>{engineCreation=null;});
  return engineCreation;
}
async function engine(cmd,data={}){await ensureEngine();return rawEngine(cmd,data);}
// 크롬 재시작·충돌·처리 탭 닫힘 뒤에는 메모리의 작업 큐가 사라진다. 실제 작업이 없는 '처리 중' 상태를 '중단됨'으로 돌려
// 학생이 '다시 시도'로 이어서 처리할 수 있게 한다(독립 검토 F1).
async function reconcile(){
  const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});
  let jobs=new Set();
  if(contexts.length){try{const r=await rawEngine('jobs');jobs=new Set([r.running,...(r.queued||[])].filter(Boolean));}catch{}}
  await mutate(s=>{for(const [id,st] of Object.entries(s.statuses)){
    if(['queued','running'].includes(st?.state)&&!jobs.has(id))s.statuses[id]={...st,state:'paused',step:'중단됨 · 다시 시도하면 이어서 처리해요',preview:null,updatedAt:Date.now()};
    else if(st?.state==='summarizing'&&!active.has(id))s.statuses[id]={...st,state:'error',step:'처리 오류',error:'Chrome이 닫히거나 다시 시작되어 AI 요약이 중단됐어요. "다시 시도"를 누르세요(이미 쓴 사용량은 돌아오지 않아요).',updatedAt:Date.now()};
  }});
}
reconcile().catch(()=>{});
chrome.runtime.onStartup?.addListener(()=>{reconcile().catch(()=>{});});
async function chooseProvider(settings){if(settings.provider!=='auto')return settings.provider;const host=await nativeCall({cmd:'detect'});if(host.claude)return 'claude';if(host.codex)return 'codex';throw new Error('Claude Code 또는 Codex CLI를 설치하고 로그인하세요.');}
const settingsKey=s=>JSON.stringify([s.mode,s.provider,s.claudeModel,s.codexModel,s.preset,s.confirmBeforeSend]);
const modelFor=(provider,s)=>provider==='codex'?s.codexModel:s.claudeModel;
async function pauseAudioQueue(){const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});if(contexts.length)await rawEngine('pauseQueue');for(const c of asrJobs.values())c.abort();}
async function packHash(pack){const data=new TextEncoder().encode(JSON.stringify({prompt:pack.prompt,images:pack.images}));const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');}
// 받아쓰기가 끝나 HTML을 만들 수 있는 상태. AI 요약 여부와 관계없다. 요약이 실패한 '오류'도 transcribed면 받을 수 있다.
const DOWNLOADABLE=new Set(['done','awaiting_confirmation','complete']);
const canDownload=st=>DOWNLOADABLE.has(st?.state)||st?.transcribed===true;
// CLI가 돌려준 영어 오류 중 사용자가 직접 해결할 수 있는 것은 한국어 안내로 바꾼다(원문은 뒤에 남긴다).
export function friendlyError(message){
  const text=String(message||'');
  if(/claude/i.test(text)&&/does not support this model|newer is required|claude update/i.test(text))return 'Claude Code가 오래되어 선택한 모델을 쓸 수 없습니다. 터미널에서 claude update를 실행한 뒤 다시 시도하세요. (원문: '+text.slice(0,160)+')';
  return text;
}
// KLAS 강의 제목은 보통 'N주차 …'로 시작한다. 그때 주차를 또 붙이면 '4주차_4주차 1차시….html'이 됐다(E2E 실측).
export function downloadNames(meta,rawTitle,id){
  const course=safeName(meta.course||'과목 미지정'),title=safeName(rawTitle),week=meta.week?`${meta.week}주차`:'';
  const prefix=week&&!title.replace(/\s+/g,'').startsWith(week)?week+'_':'';
  return [`KLAS요약/${course}/${prefix}${title}.html`,`klasnote-${week?meta.week+'w_':''}${id}.html`];
}
// 설정에서 고른 저장 폴더에 쓸 때의 이름: 그 폴더 안의 <과목>/<파일>.html (KLAS요약 폴더는 만들지 않는다).
export function folderNames(meta,rawTitle){const [,folder,file]=downloadNames(meta,rawTitle,'').at(0).split('/');return {folder,name:file.replace(/\.html$/,'')};}
// 옛 연결 프로그램은 저장 위치 명령을 모른다. 그 경우 install을 다시 하라고 안내한다.
const saveHostError=e=>/알 수 없는 명령/.test(String(e?.message))?Object.assign(new Error('연결 프로그램이 옛 버전이라 저장 위치를 쓸 수 없어요. 받은 ZIP 폴더에서 install을 다시 실행한 뒤 다시 시도하세요.'),{code:'HOST_OLD'}):e;
// 공지 링크처럼 KLAS 목록을 거치지 않고 연 강의는 목록 정보가 없어 패널에 '강의 <ID>'로 보였다.
// 강의 서버(content.php)의 제목으로 이름만 채운다. 나중에 KLAS 목록을 열면 목록 정보(과목·주차 포함)로 바뀐다.
const titleTried=new Set();
async function fillTitle(id){
  if(titleTried.has(id))return;titleTried.add(id);
  const {title}=await engine('contentTitle',{contentId:id});
  if(title)await mutate(s=>{if(!s.metadata[id]?.title)s.metadata[id]=cleanMeta({...s.metadata[id],title});});
}
// 공지 링크로 연 강의는 과목을 모른다. 플레이어를 품은 KLAS 화면(또는 강의 창을 띄운 KLAS 탭)에서
// 지금 고른 과목을 물어 채운다. 목록에서 받은 과목이 있으면 묻지 않고, 나중에 목록을 열면 목록이 이긴다.
let COURSE_RETRY_MS=1000;export function setCourseRetry(ms){COURSE_RETRY_MS=ms;}
async function pageCourse(tabId){
  if(!Number.isInteger(tabId)||tabId<0)return '';
  // 강의 프레임이 KLAS 화면의 스크립트보다 먼저 뜰 수 있어, 아직 받을 곳이 없으면 잠깐 기다렸다 다시 묻는다.
  for(let i=0;i<5;i++){
    try{const r=await chrome.tabs.sendMessage(tabId,{target:'klas-status',type:'course'},{frameId:0});return typeof r?.course==='string'?r.course.trim():'';}
    catch{await new Promise(r=>setTimeout(r,i<4?COURSE_RETRY_MS:0));}
  }
  return '';
}
async function fillCourse(id,tab){
  const course=await pageCourse(tab?.id)||await pageCourse(tab?.openerTabId);
  if(course)await mutate(s=>{if(!s.metadata[id]?.course)s.metadata[id]=cleanMeta({...s.metadata[id],course});});
}
async function download(id){
  const s=await allowed(id);
  const cached=await engine('getSummary',{contentId:id});
  const item=s.settings.mode==='ai'?cached.item:null;
  // 설정에서 저장 폴더를 골랐으면 연결 프로그램이 그 폴더에 쓴다(확장은 다운로드 폴더 밖에 쓸 수 없다).
  const {saveDir}=await chrome.storage.local.get('saveDir');
  const report=asText=>engine('report',{contentId:id,asText,summary:item?.summary??null,meta:{aiLabel:item?.aiLabel??'AI 요약 없음',createdAt:item?.createdAt??Date.now()}});
  let r;
  try{r=await report(!!saveDir);}
  catch(e){
    // 상태는 완료인데 이 Chrome 저장소에 받아쓰기가 없으면(다른 프로필에서 처리했거나 지워진 경우) 다시 받아쓰도록 안내한다.
    if(!/아직 받아쓰기가 끝나지 않았습니다/.test(String(e.message)))throw e;
    await patch(id,{state:'paused',step:'저장된 받아쓰기가 없어요 · 지금 요약을 누르면 다시 받아써요',transcribed:false,error:null});
    throw new Error('이 Chrome에 저장된 받아쓰기가 없습니다. "지금 요약"을 누르면 다시 받아씁니다.');
  }
  const meta=s.metadata[id]??{};
  if(saveDir){
    try{
      if(typeof r.html!=='string')throw new Error('HTML을 만들지 못했어요.');
      const w=await nativeCall({cmd:'saveHtml',...folderNames(meta,r.title),html:r.html});
      await patch(id,{savedPath:w.path,downloadId:null});
      return {savedPath:w.path,outcome:'complete'};
    }catch(e){
      // 연결 프로그램에 저장 폴더가 없으면(설정 파일이 지워짐 등) 기본 위치(다운로드 폴더)로 받는다.
      if(e?.code!=='SAVE_DIR_MISSING')return {outcome:'failed:'+(e?.code||'SAVE'),error:saveHostError(e).message};
      await chrome.storage.local.remove('saveDir');
      r=await report(false);
    }
  }
  if(typeof r.url!=='string'||!r.url.startsWith('blob:'+SELF.slice(0,-1)+'/'))throw new Error('다운로드 주소 오류');
  // Chrome이 경로를 거부하면('Invalid filename': OS가 한글 폴더 이름을 못 쓰는 설정, 너무 긴 경로 등) 영문 이름으로 한 번 더 받는다.
  // 전에는 이 영어 오류가 그대로 학생에게 보였다(E2E 실측).
  const names=downloadNames(meta,r.title,id);
  let downloadId,lastError;
  for(const filename of names){
    try{downloadId=await chrome.downloads.download({url:r.url,filename,conflictAction:'uniquify',saveAs:false});break;}
    catch(e){lastError=e;if(!/invalid filename/i.test(String(e?.message)))break;}
  }
  if(!Number.isInteger(downloadId))throw new Error(/invalid filename/i.test(String(lastError?.message))?'이 PC에서 파일 이름을 만들지 못했어요. Chrome 설정의 다운로드 위치가 있는 폴더인지 확인한 뒤 다시 받아 주세요.':`HTML을 저장하지 못했어요: ${String(lastError?.message||lastError).slice(0,160)}`);
  // '다운로드 전에 저장 위치 묻기'를 켠 Chrome은 saveAs:false여도 저장 창을 띄운다. 요청만 보고 '저장했어요'라고
  // 하면 창을 닫은 학생에게 파일 없이 'HTML 저장됨'이 남았다(E2E 실측). 잠깐 기다려 실제 결과를 돌려준다.
  const outcome=await settleDownload(downloadId);
  if(outcome==='complete'||outcome==='pending')await patch(id,{downloadId,savedPath:null});
  return {downloadId,outcome};
}
function settleDownload(downloadId,ms=3000){
  return new Promise(resolve=>{
    let done=false;
    const finish=v=>{if(done)return;done=true;clearTimeout(timer);chrome.downloads.onChanged?.removeListener(on);resolve(v);};
    const ended=(state,error)=>state==='complete'?'complete':state==='interrupted'?(/USER_CANCEL/.test(String(error))?'cancelled':'failed:'+(error||'INTERRUPTED')):null;
    const on=d=>{if(d.id===downloadId){const v=ended(d.state?.current,d.error?.current);if(v)finish(v);}};
    const timer=setTimeout(()=>finish('pending'),ms);
    chrome.downloads.onChanged?.addListener(on);
    Promise.resolve(chrome.downloads.search?.({id:downloadId})).then(items=>{const v=ended(items?.[0]?.state,items?.[0]?.error);if(v)finish(v);},()=>{});
  });
}
// 저장 창에서 위치를 고른 뒤에 끝난 다운로드: 그때 'HTML 저장됨'으로 바꾼다.
chrome.downloads?.onChanged?.addListener(d=>{
  if(d.state?.current!=='complete')return;
  mutate(s=>{for(const [id,st] of Object.entries(s.statuses))if(st?.rawPending===d.id)s.statuses[id]={...st,rawPending:null,rawSaved:READY.has(st.state)||st.rawSaved===true,updatedAt:Date.now()};}).catch(()=>{});
});
// 마지막으로 받은 HTML을 파일 탐색기(Finder)에서 보여 준다. 파일을 옮기거나 지웠으면 다시 받으라고 안내한다.
async function showDownload(id){
  const st=(await state()).statuses[id];
  // 설정한 저장 폴더에 받은 파일은 연결 프로그램이 탐색기(Finder)에서 보여 준다.
  if(typeof st?.savedPath==='string'){try{await nativeCall({cmd:'revealSaved',path:st.savedPath});}catch(e){throw saveHostError(e);}return {};}
  const d=st?.downloadId;
  if(!Number.isInteger(d))throw new Error('받은 HTML이 없어요. 먼저 HTML을 받으세요.');
  const [item]=await chrome.downloads.search({id:d});
  if(!item?.exists||item.state!=='complete')throw new Error('파일을 찾지 못했어요. 옮기거나 지웠다면 HTML을 다시 받으세요.');
  chrome.downloads.show(d);return {};
}
// 목록의 'HTML 받기'로 원문을 받은 '확인 필요' 강의는 저장된 것으로 보고 확인 필요에서 뺀다(요약은 계속 가능).
const READY=new Set(['done','awaiting_confirmation']);
const needsReview=st=>READY.has(st?.state)&&st?.rawSaved!==true;
// 요약은 저장됐는데 저장 창을 닫았거나 저장이 실패한 경우: 완료로 두되 HTML이 없다고 알린다(다시 받기는 무료).
const savedStep=(r,ok)=>r.outcome==='complete'?ok:r.outcome==='pending'?'HTML 저장 위치를 고르는 중':r.error?'요약은 저장됨 · 설정한 저장 폴더에 쓰지 못했어요 (설정 › 저장 위치 확인 후 HTML 다시 저장)':'요약은 저장됨 · HTML은 저장하지 않았어요 (HTML 다시 저장 가능)';
async function downloadFromList(id){
  const r=await download(id);
  if(r.error)throw new Error(r.error);
  if(r.outcome==='cancelled')throw new Error('저장을 취소했어요. 다시 받으려면 HTML 받기를 누르세요.');
  if(r.outcome.startsWith('failed:'))throw new Error(`HTML을 저장하지 못했어요 (${r.outcome.slice(7)}). 다운로드 폴더와 남은 저장 공간을 확인해 주세요.`);
  const pending=r.outcome==='pending';
  await mutate(s=>{const st=s.statuses[id];if(st)s.statuses[id]={...st,...(pending?{rawPending:r.downloadId}:READY.has(st.state)?{rawSaved:true,rawPending:null}:{}),updatedAt:Date.now()};});
  return {downloadId:r.downloadId,pending,...(r.savedPath?{savedPath:r.savedPath}:{})};
}
async function enqueue(id,{auto=false,force=false}={}){
  const s=await allowed(id);deleted.delete(id);
  if(s.statuses[id]?.state==='summarizing')throw new Error('현재 AI 요약 중입니다.');
  if(!s.settings.asrConsent)throw new Error('설정에서 Groq 음성 전송 동의를 확인하세요.');
  const groq=await nativeCall({cmd:'groqStatus'});
  if(!groq.configured)throw new Error('설정에서 Groq Free 계정의 API 키를 저장하세요.');
  await patch(id,{intent:{auto,force,settingsKey:settingsKey(s.settings)},error:null});
  await engine('enqueue',{contentId:id,meta:s.metadata[id]??{},manual:!auto});
  return {pending:true};
}
async function prepare(id,force=false,{poll=false,note=false}={}){
  if(active.has(id))throw new Error('이 강의는 이미 처리 중입니다.');
  deleted.delete(id);
  const s=await allowed(id);
  if(note&&s.settings.mode!=='ai')throw new Error('요약 노트는 AI 모드에서 만들 수 있습니다. 원문만 모드에서는 Groq 받아쓰기와 원문 HTML만 만듭니다.');
  const found=await engine('lecture',{contentId:id});
  if(note&&found.item?.state!=='done')throw new Error('저장된 받아쓰기가 없습니다. 강의 목록에서 받아쓰기를 완료한 뒤 다시 눌러 주세요.');
  // 확인 화면의 반복 확인(poll)은 상태만 보고 처리를 다시 시작하지 않는다. 그래야 '중지'가 3초 뒤 되살아나지 않고
  // 처리 내내 저장소 쓰기가 반복되지 않는다. 처리 시작은 첫 요청에서만 한다.
  if(found.item?.state!=='done'){if(poll)return {pending:true,state:s.statuses[id]?.state??null};return enqueue(id,{force});}
  const cached=await engine('getSummary',{contentId:id});
  const local=s.settings.mode==='local',useCache=cached.item?.summaryFormat===SUMMARY_FORMAT&&!force;
  const outdatedSummary=!!cached.item&&!useCache&&!force&&!local;
  const provider=local?'local':useCache?cached.item.provider:await chooseProvider(s.settings);
  const pack=local||useCache?null:await engine('pack',{contentId:id,preset:s.settings.preset,provider});
  if(pack)checkPayload({cmd:'summarize',provider,model:modelFor(provider,s.settings),prompt:pack.prompt,images:pack.images});
  const requestId=crypto.randomUUID();
  const ticket={requestId,expires:Date.now()+20*60*1000,settingsKey:settingsKey(s.settings),provider,local,cached:useCache,force,hash:pack?await packHash(pack):null};
  const keepComplete=s.statuses[id]?.state==='complete'&&(local||useCache);
  await patch(id,{ticket,error:null,state:keepComplete?'complete':local||useCache?'done':'awaiting_confirmation',step:keepComplete?s.statuses[id].step:local?'로컬 HTML 준비됨':useCache?'저장된 요약 사용':'전송 확인 대기',estimate:pack?.estimate??{text:0,images:0,overhead:0,total:0}});
  return {requestId,estimate:pack?.estimate??{text:0,images:0,overhead:0,total:0},title:found.item.title,provider,cached:useCache,local,outdatedSummary};
}
async function summarize(id,requestId){
  if(active.has(id))throw new Error('이 강의는 이미 처리 중입니다.');
  active.add(id);
  let ticketOk=false;
  try{
    const s=await allowed(id),ticket=s.statuses[id]?.ticket;
    if(!ticket||ticket.requestId!==requestId||ticket.expires<Date.now()||ticket.settingsKey!==settingsKey(s.settings))throw new Error('확인 정보가 만료되었거나 설정이 변경되었습니다. 다시 견적을 확인하세요.');
    // Consume before any paid call, so duplicate clicks/replays cannot charge twice.
    await patch(id,{ticket:null,intent:null});ticketOk=true;
    if(ticket.local||ticket.cached){const r=await download(id);await patch(id,{state:'complete',step:savedStep(r,'HTML 저장 완료'),error:null});return r;}
    const pack=await engine('pack',{contentId:id,preset:s.settings.preset,provider:ticket.provider});
    if(await packHash(pack)!==ticket.hash)throw new Error('전송할 내용이 변경되었습니다. 견적을 다시 확인하세요.');
    const request={cmd:'summarize',provider:ticket.provider,model:modelFor(ticket.provider,s.settings),prompt:pack.prompt,images:pack.images};checkPayload(request);
    if(deleted.has(id))throw new Error('작업이 중지되었습니다.');
    await patch(id,{state:'summarizing',step:'개인 계정으로 AI 요약 중'});
    const controller=new AbortController();nativeJobs.set(id,controller);
    const response=await nativeCall(request,{signal:controller.signal});
    const summary=parseSummary(response.text);
    if(!summary.overview.trim()&&!summary.exam.length)throw new Error('AI 응답에 사용할 수 있는 요약이 없습니다.');
    summary.slides=[]; // 요약은 강의 전체에 모으고 슬라이드에는 원문만 남긴다.
    const latest=await state();
    if(deleted.has(id)||!latest.settings.consent||latest.settings.mode!=='ai')throw new Error('작업이 취소되어 결과를 저장하지 않았습니다.');
    const aiLabel=ticket.provider==='codex'?`Codex · ${s.settings.codexModel}`:`Claude · ${s.settings.claudeModel}`;
    await engine('saveSummary',{contentId:id,item:{contentId:id,summary,summaryFormat:SUMMARY_FORMAT,provider:ticket.provider,aiLabel,createdAt:Date.now(),usage:response.usage,rawText:String(response.text||'').slice(0,400000)}});
    const r=await download(id);await patch(id,{state:'complete',step:savedStep(r,'개인 요약 HTML 저장 완료'),usage:response.usage,error:null});return r;
  }catch(e){
    // 확인 화면도 목록과 같은 안내를 보여 주도록 던지는 오류의 메시지도 바꾼다(E2E: 확인 화면에만 영어 원문이 떴다).
    const msg=friendlyError(e?.message||e);if(e instanceof Error)e.message=msg;
    if(!deleted.has(id))await patch(id,{state:'error',step:'요약 오류 · 받아쓰기 원문 HTML은 받을 수 있어요',error:msg,...(ticketOk?{transcribed:true}:{})});throw e;}finally{active.delete(id);nativeJobs.delete(id);}
}
async function afterTranscription(id){
  const s=await state(),intent=s.statuses[id]?.intent;
  if(!intent||!s.settings.consent||!s.opened[id]||active.has(id)||deleted.has(id))return;
  if(intent.settingsKey!==settingsKey(s.settings)){await patch(id,{intent:null,state:'done',step:'설정 변경됨 · 수동 실행 가능'});return;}
  // 받아쓰기 완료만으로 요약·HTML 생성·CLI 감지를 시작하지 않는다. 사용자가 강의를 선택한 뒤 prepare/summarize한다.
  await patch(id,{intent:null,ticket:null,state:'done',step:'받아쓰기 완료'});
}
// '지금 요약'·'다시 시도': 받아쓰기가 아직이면 확인 화면 없이 처리만 시작한다. 끝나면 목록·패널에 'HTML 받기'가 뜬다.
// 요약 노트는 완료된 강의를 사용자가 선택할 때만 만든다.
async function startProcessing(id){
  const s=await state();
  if(!s.settings.consent){await chrome.tabs.create({url:SELF+'consent.html'});throw new Error('처음 실행 안내를 확인한 뒤 다시 눌러 주세요.');}
  if(['queued','running','summarizing'].includes(s.statuses[id]?.state))return {pending:true};
  return enqueue(id,{auto:true});
}
async function openConfirm(id,force=false,sender){
  const tabId=sender?.tab?.id,fromPanel=!sender?.tab&&String(sender?.url||'').startsWith(SELF+'sidepanel.html');
  const query=`id=${id}&panel=1${force?'&force=1':''}`;
  // Chrome은 이미 열린 패널을 나중에 바꾼 탭 경로로 옮기지 않는다(E2E 실측: 패널이 닫혀 있을 때 목록만 떴다).
  // 그래서 탭 경로를 먼저 정한 뒤 연다. open()은 클릭 직후(storage를 기다리기 전)에 불러야 해서 둘 다 기다리지 않고 바로 보낸다.
  // 탭 번호를 넘겨 되돌아갈 때 그 탭의 경로를 바꾼다(전역 경로보다 탭 경로가 우선).
  let opening=Promise.resolve(false);
  if(chrome.sidePanel&&Number.isInteger(tabId)){
    chrome.sidePanel.setOptions({tabId,path:`confirm.html?${query}&tab=${tabId}`}).catch(()=>{});
    opening=chrome.sidePanel.open({tabId}).then(()=>true,()=>false);
  }
  const resetTab=()=>{if(chrome.sidePanel&&Number.isInteger(tabId))chrome.sidePanel.setOptions({tabId,path:'sidepanel.html'}).catch(()=>{});};
  try{await allowed(id);}catch(e){resetTab();throw e;}
  // 패널 안의 버튼은 패널 문서가 직접 확인 화면으로 이동한다(sidepanel.js). 경로만 바꾸면 탭별 패널이 그대로였다.
  if(fromPanel)return {panel:true,url:`confirm.html?${query}`};
  if(await opening)return {panel:true};
  resetTab();
  const tabs=await chrome.tabs.create({url:`${SELF}confirm.html?id=${id}${force?'&force=1':''}`});return {tabId:tabs.id};
}
const uiHandlers={
  async getState(){return {...await state(),queue:await queueOrder()};},
  showDownload:m=>showDownload(requiredId(m.contentId)),
  async saveSettings(m){const s=await mutate(s=>{s.settings=cleanSettings(m.settings,s.settings);});if(m.settings?.asrConsent===false)await pauseAudioQueue();return {settings:s.settings};},
  async setConsent(m){if(!['local','ai'].includes(m.mode))throw new Error('처리 모드 오류');const s=await mutate(s=>{s.settings={...s.settings,consent:true,mode:m.mode,asrConsent:m.asrConsent===true};});return {settings:s.settings};},
  detect:()=>nativeCall({cmd:'detect'}),
  async test(){const s=await state();if(!s.settings.consent||s.settings.mode!=='ai')throw new Error('AI 모드 동의 후 연결 테스트가 가능합니다.');const provider=await chooseProvider(s.settings);return nativeCall({cmd:'test',provider,model:modelFor(provider,s.settings)});},
  codexModels:()=>nativeCall({cmd:'codexModels'}),
  async getLibrary(){const [items,summaries]=await Promise.all([store.allLectures(),store.allSummaries()]);return {items,summaries:Object.fromEntries(summaries.map(x=>[x.contentId,{createdAt:x.createdAt,aiLabel:x.aiLabel}]))};},
  async deleteLecture(m){const id=requiredId(m.contentId);if(active.has(id))throw new Error('AI 요청이 끝난 뒤 삭제할 수 있습니다.');const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});if(contexts.length)await rawEngine('remove',{contentId:id});else await store.deleteLecture(id);deleted.add(id);await mutate(s=>{delete s.statuses[id];s.dismissed[id]=Date.now();});return {};},
  // 전체 삭제: 처리 중(받아쓰기·AI 요약)인 강의는 건너뛰고 나머지 기록을 모두 지운 뒤 목록에서 뺀다. 받은 HTML 파일은 그대로 둔다.
  async deleteAll(){
    const s=await state(),contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});
    const stored=new Set((contexts.length?(await rawEngine('list')).items:await store.allLectures()).map(x=>x.contentId));
    // 이미 지워 목록에서 뺀 강의(상태·저장 기록 없음)는 다시 세지 않는다.
    const ids=new Set([...Object.keys(s.statuses),...stored,...Object.keys(s.opened).filter(id=>!s.dismissed[id])]);
    const removed=[];let skipped=0;
    for(const id of ids){
      if(active.has(id)||['queued','running','summarizing'].includes(s.statuses[id]?.state)){skipped++;continue;}
      try{if(contexts.length)await rawEngine('remove',{contentId:id});else await store.deleteLecture(id);deleted.add(id);removed.push(id);}catch{skipped++;}
    }
    await mutate(s=>{const now=Date.now();for(const id of removed){delete s.statuses[id];s.dismissed[id]=now;}});
    return {removed:removed.length,skipped};
  },
  async cancel(m){const id=requiredId(m.contentId);if(active.has(id)){deleted.add(id);nativeJobs.get(id)?.abort();await patch(id,{intent:null,ticket:null,state:'paused',step:'AI 요청 중지됨 · 이미 사용한 사용량 유지'});return {};}// 처리 문서에 먼저 '사용자 중지'를 알린 뒤 진행 중인 Groq 요청을 끊는다. 순서가 반대면 처리 문서가 끊긴 요청을
    // 일반 실패로 보고 강의를 '오류'로 바꿨다(E2E 실측: 중지 → 오류).
    // 처리 문서가 응답하지 않아도 Groq 요청은 반드시 끊는다(독립 검토 지적). 끊긴 요청은 ABORTED라 순서와 관계없이 일시정지가 된다.
    let r;try{r=await engine('cancel',{contentId:id});}finally{asrJobs.get(id)?.abort();}await patch(id,r.found?{intent:null,ticket:null,step:'중지 요청됨'}:{intent:null,ticket:null,state:'paused',step:'중지됨',preview:null});return {};},
  download:m=>downloadFromList(requiredId(m.contentId)),
  prepareSummary:m=>prepare(requiredId(m.contentId),m.force===true,{poll:m.poll===true}),
  prepareNote:m=>prepare(requiredId(m.contentId),false,{note:true}),
  summarize:m=>summarize(requiredId(m.contentId),m.requestId),
  openConfirm:(m,sender)=>openConfirm(requiredId(m.contentId),m.force===true,sender),
  startProcessing:m=>startProcessing(requiredId(m.contentId)),
  async openOptions(){await chrome.runtime.openOptionsPage();return {};},
  async openConsent(){await chrome.tabs.create({url:SELF+'consent.html'});return {};},
  async resetPanel(m){const tabId=Number.isInteger(m.tabId)&&m.tabId>=0?m.tabId:null;await chrome.sidePanel.setOptions(tabId===null?{path:'sidepanel.html'}:{tabId,path:'sidepanel.html'});return {};},
};
export async function route(m,sender){
  const role=classifySender(sender,SELF,chrome.runtime.id);if(!role)throw new Error('허용되지 않은 메시지 발신자');
  if(role==='status'||role==='list'){
    if(m.type==='getStatus'){
      const s=await state(),counts={active:0,ready:0,error:0};
      for(const status of Object.values(s.statuses)){
        if(['queued','running','summarizing'].includes(status.state))counts.active++;
        else if(needsReview(status))counts.ready++;
        else if(status.state==='error')counts.error++;
      }
      return {consent:s.settings.consent,counts};
    }
    // 경로를 먼저 목록으로 정하고 연다(openConfirm과 같은 이유). open()은 클릭 직후에 부른다.
    if(m.type==='openPanel'){chrome.sidePanel.setOptions({tabId:sender.tab.id,path:'sidepanel.html'}).catch(()=>{});await chrome.sidePanel.open({tabId:sender.tab.id});return {};}
    if(role==='status')throw new Error('상태 표시에서 허용되지 않은 요청');
  }
  if(role==='engine'){
    if(m.type==='cancelAudio'){asrJobs.get(requiredId(m.contentId))?.abort();return {};}
    if(m.type==='transcribeAudio'){
      const id=requiredId(m.contentId);
      if(asrJobs.has(id))throw new Error('이 강의는 이미 받아쓰기 중입니다.');
      const controller=new AbortController();asrJobs.set(id,controller);
      try{
        const s=await allowed(id);
        if(!s.settings.asrConsent)throw new Error('Groq 음성 전송 동의가 필요합니다.');
        return await nativeCall({cmd:'transcribeGroq',audioB64:m.audioB64,offset:m.offset,duration:m.duration},{signal:controller.signal});
      }
      // 받아쓰기 응답 검사는 연결 프로그램 쪽에 있다. 옛 호스트가 남아 있으면 그 안내를 붙인다.
      catch(e){if(e?.code==='GROQ_RESPONSE')e.message=hostUpdateHint(e.message,e.hostVersion,chrome.runtime.getManifest?.().version);throw e;}
      finally{if(asrJobs.get(id)===controller)asrJobs.delete(id);}
    }
    if(m.type!=='status'||!validId(m.contentId))throw new Error('처리 상태 메시지 오류');
    const id=m.contentId.toLowerCase();if(deleted.has(id))return {};
    const input=m.patch??{},p={};
    for(const k of ['state','step','progress','title','preview','slides','error'])if(Object.hasOwn(input,k))p[k]=input[k];
    if(p.error!==undefined)p.error=p.error==null?null:String(p.error).slice(0,300);
    if(p.preview!==undefined)p.preview=String(p.preview).slice(0,400);if(p.slides!==undefined)p.slides=Math.max(0,Math.min(10000,Math.floor(Number(p.slides)||0)));
    if(p.state&&!['queued','running','done','paused','error'].includes(p.state))throw new Error('상태 오류');
    if(p.progress!==undefined)p.progress=Math.max(0,Math.min(1,Number(p.progress)||0));
    if(p.title)p.title=String(p.title).slice(0,200);if(p.step)p.step=String(p.step).slice(0,500);
    // 받아쓰기 완료 여부를 남겨, 이후 요약이 실패해도 원문 HTML을 받을 수 있게 한다.
    if(p.state==='done')p.transcribed=true;else if(p.state==='running'){p.transcribed=false;p.rawSaved=false;}
    // 대기에 들어간 시각과 이번 처리의 시작 시각·진행률을 남겨 화면에서 남은 시간을 어림한다.
    await mutate(s=>{const prev=s.statuses[id]??{},now=Date.now(),extra={};
      if(p.state==='queued'&&prev.state!=='queued')extra.queuedAt=now;
      if(p.state==='running'&&prev.state!=='running'){extra.runStartedAt=now;extra.runStartProgress=p.progress??prev.progress??0;}
      s.statuses[id]={...prev,...p,...extra,updatedAt:now};});
    if(p.state==='done')afterTranscription(id).catch(e=>patch(id,{state:'error',error:String(e.message||e),intent:null}));return {};
  }
  if(role==='ui'){
    // 저장 위치는 설정 화면에서만 바꾼다. 폴더는 연결 프로그램이 띄운 이 PC의 선택 창으로만 고르고, 여기에는 표시·경로 선택용 사본만 둔다.
    if(['saveDirStatus','pickSaveDir','clearSaveDir'].includes(m.type)){
      if(new URL(sender.url).pathname!=='/options.html')throw new Error('저장 위치는 설정 화면에서만 바꿀 수 있습니다.');
      let r;try{r=await nativeCall({cmd:m.type});}catch(e){throw saveHostError(e);}
      if(typeof r.dir==='string'&&r.dir)await chrome.storage.local.set({saveDir:r.dir});else await chrome.storage.local.remove('saveDir');
      return {dir:typeof r.dir==='string'?r.dir:null,exists:r.exists===true,cancelled:r.cancelled===true};
    }
    if(['groqStatus','saveGroqKey','removeGroqKey','testGroq'].includes(m.type)){
      if(new URL(sender.url).pathname!=='/options.html')throw new Error('Groq 키는 설정 화면에서만 관리할 수 있습니다.');
      if(m.type==='groqStatus')return nativeCall({cmd:'groqStatus'});
      if(m.type==='removeGroqKey'){await pauseAudioQueue();return nativeCall({cmd:'groqRemoveKey'});}
      if(m.type==='saveGroqKey')return nativeCall({cmd:'groqSaveKey',apiKey:m.apiKey});
      const r=await nativeCall({cmd:'groqTest'});
      if((await state()).settings.asrConsent)await engine('resumeQueue');
      return r;
    }
    if(!Object.hasOwn(uiHandlers,m.type))throw new Error('알 수 없는 요청');return uiHandlers[m.type](m,sender);
  }
  if(role==='list'){
    if(m.type==='getState')return {...await state(),queue:await queueOrder()};
    if(m.type==='registerLectures'){
      if(!Array.isArray(m.items)||m.items.length>1000)throw new Error('강의 목록 오류');
      // KLAS 진도가 0%보다 큰 강의는 학생이 이미 연 강의로 인정한다(설치 전에 다 들은 강의도 다시 열 필요 없음).
      // 진도 값은 페이지가 주는 정보라 위조될 수 있지만, 이것만으로는 처리·전송이 시작되지 않고 학생의 클릭과 확인이 여전히 필요하다.
      await mutate(s=>{for(const item of m.items)if(validId(item.contentId)){const id=item.contentId.toLowerCase();s.metadata[id]=cleanMeta(item);if(Number(item.prog)>0&&!s.opened[id])s.opened[id]=Date.now();}});return {};
    }
    if(m.type==='openOptions'){await chrome.runtime.openOptionsPage();return {};}
    const id=requiredId(m.contentId);
    if(m.type==='setAuto'){
      const s=await state();if(!s.settings.consent){await chrome.tabs.create({url:SELF+'consent.html'});throw new Error('처음 실행 안내를 확인한 뒤 켜 주세요.');}
      if(typeof m.enabled!=='boolean')throw new Error('스위치 값 오류');await patch(id,{auto:m.enabled});return {};
    }
    if(m.type==='manualSummary')return openConfirm(id,false,sender);
    if(m.type==='startProcessing')return startProcessing(id);
    // 목록의 'HTML 받기': 받아쓰기가 끝난 강의를 저장된 결과로 만든다(AI 호출 없음). 요약 전이면 원문만 담긴다.
    if(m.type==='showDownload')return showDownload(id);
    if(m.type==='download'){const s=await state();if(!canDownload(s.statuses[id]))throw new Error('받아쓰기가 끝난 강의만 받을 수 있습니다.');return downloadFromList(id);}
    throw new Error('목록에서 허용되지 않은 요청');
  }
  if(role==='player'){
    // 강의 재생 중 신호: 처리 엔진이 떠 있을 때만 전달해 재생 중엔 받아쓰기를 1개로 줄인다(GPU 경합 방지).
    if(m.type==='playerAlive'){const c=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[SELF+'offscreen.html']});if(c.length)await rawEngine('playerAlive').catch(()=>{});return {};}
    if(m.type!=='lectureOpened')throw new Error('플레이어에서 허용되지 않은 요청');
    const id=requiredId(m.contentId),url=new URL(sender.url);
    const pathId=url.pathname.match(/^\/em\/([0-9a-f]{8,32})(?:\/|$)/i)?.[1];
    const queryId=url.searchParams.get('content_id')??url.searchParams.get('contentId');
    if((pathId??queryId)?.toLowerCase()!==id)throw new Error('플레이어 URL과 강의 ID가 다릅니다.');
    const s=await mutate(s=>{s.opened[id]=Date.now();});
    const st=s.statuses[id],now=Date.now();if(now-(lastOpened.get(id)||0)<10_000)return {};lastOpened.set(id,now);
    if(!s.metadata[id]?.title)fillTitle(id).catch(()=>{});
    if(!s.metadata[id]?.course)fillCourse(id,sender.tab).catch(()=>{});
    if(s.settings.consent&&st?.auto&&!['complete','queued','running','summarizing','awaiting_confirmation','done'].includes(st?.state))await enqueue(id,{auto:true});return {};
  }
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m?.target!=='bg')return;
  route(m,sender).then(r=>reply({ok:true,...r}),e=>reply({ok:false,error:String(e.message||e),code:e.code,retryAt:e.retryAt}));return true;
});
chrome.runtime.onInstalled.addListener(async({reason})=>{const s=await mutate(()=>{});if(reason==='install'&&!s.settings.consent)await chrome.tabs.create({url:SELF+'consent.html'});});
chrome.sidePanel?.setPanelBehavior({openPanelOnActionClick:true}).catch(()=>{});
