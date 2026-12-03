// Groq 받아쓰기와 로컬 슬라이드 캡처. 음성 인식 모델·PCM·GPU 추론을 만들지 않는다.
import {createSource,loadContentInfo,loadContentTitle,openMp4,fetchWindow,decodeKeyframes} from './src/core/media.js';
import {remuxAudioM4a,audioBase64} from './src/core/aac.js';
import {WINDOW,TAIL,commitWindow} from './src/core/window.js';
import {PAD,MAX_PER_WINDOW,MIN_GAP_MS,numbersIn,numberMismatch} from './src/core/numcheck.js';
import {createSlideDetector,toJpeg} from './src/core/slides.js';
import {buildPack,groupBySlide} from './src/core/pack.js';
import {buildReport} from './src/core/report.js';
import * as store from './src/core/store.js';
const MAX_WINDOW_BYTES=32*1024*1024,MODEL='whisper-large-v3-turbo';
const queue=[],cancelled=new Set();
let running=null,activeAbort=null,waiting=null,retryAt=0,retryTimer=null,lastGroqAt=0,transientFails=0;
// 와이파이 끊김·절전 복귀·Groq 5xx는 잠깐 뒤 저절로 다시 시도한다(전에는 키 문제처럼 수동 재개를 기다렸다).
// 계속 실패하면 수동 대기로 넘겨 끝없이 요청하지 않는다.
const TRANSIENT_DELAYS=[30e3,60e3,120e3,240e3,300e3,300e3];
const CONNECTION_STEP='Groq 연결 대기 · 설정에서 키 확인 후 연결 테스트를 눌러 주세요.';
const pausedError=()=>Object.assign(new Error('사용자가 중지함'),{paused:true});
async function bg(type,data={}){const r=await chrome.runtime.sendMessage({target:'bg',type,...data});if(!r?.ok)throw Object.assign(new Error(r?.error||'연결 프로그램이 응답하지 않습니다.'),{code:r?.code,retryAt:r?.retryAt});return r;}
const status=(contentId,patch)=>chrome.runtime.sendMessage({target:'bg',type:'status',contentId,patch}).catch(()=>{});
function abortable(promise,signal){return new Promise((resolve,reject)=>{const abort=()=>finish(reject,pausedError());const finish=(fn,v)=>{signal.removeEventListener('abort',abort);fn(v);};Promise.resolve(promise).then(v=>finish(resolve,v),e=>finish(reject,e));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});}
// 재개 시각을 한국어로 짧게(오늘이면 시각만). 브라우저 언어가 영어여도 '12/3/2026, 5:48:46 AM' 대신 '오후 3:12'로 보인다.
const whenText=t=>{const d=new Date(t),same=d.toDateString()===new Date().toDateString();return d.toLocaleString('ko-KR',same?{hour:'numeric',minute:'2-digit'}:{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'});};
const mmss=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(Math.floor(x%60)).padStart(2,'0');
async function run(job){
 const {contentId}=job,controller=new AbortController(),signal=controller.signal;activeAbort=controller;
 const checkCancel=()=>{if(signal.aborted||cancelled.has(contentId))throw pausedError();};
 const src=createSource((url,init)=>fetch(url,{...init,signal}));let det;
 try{
  checkCancel();let lec=await store.get('lectures',contentId);
  if(!lec){const info=await loadContentInfo(src,contentId);checkCancel();const extra=job.meta??{};
   lec={...info,title:info.title||String(extra.title||'').slice(0,200),course:String(extra.course||'').slice(0,100),professor:String(extra.professor||'').slice(0,50),week:Number(extra.week)||null,module:String(extra.module||'').slice(0,200),period:String(extra.period||'').slice(0,60),progressSec:0,state:'running',createdAt:Date.now()};}
  if(lec.state==='done')return status(contentId,{state:'done',progress:1,title:lec.title});
  const prevSlides=await store.byLecture('slides',contentId);
  const resumeAt=lec.progressSec||0;
  await store.deleteFrom(contentId,resumeAt);checkCancel();
  lec={...lec,state:'running',progressSec:resumeAt,error:null,asrModel:MODEL,asrProvider:'groq'};
  await store.put('lectures',lec);await status(contentId,{state:'running',progress:resumeAt/lec.duration,title:lec.title,step:'압축 음성 준비 중'});
  const mp4=await openMp4(src,lec.mediaUrl);checkCancel();const end=mp4.duration;
  const pendingSlide=prevSlides.findLast(s=>s.pending&&s.start<resumeAt);
  let seed=null;
  if(pendingSlide){const bitmap=await createImageBitmap(pendingSlide.blob);if(signal.aborted){bitmap.close();checkCancel();}seed={start:pendingSlide.start,bitmap};}
  det=createSlideDetector({seed});let slideCount=prevSlides.filter(s=>!s.pending).length;const skippedVideo=[];
  const saveSlides=async slides=>{for(const slide of slides){try{checkCancel();const blob=await toJpeg(slide.bitmap,{maxWidth:1280});checkCancel();await store.putMany('slides',[{contentId,start:slide.start,end:slide.end,blob}]);slideCount++;}finally{slide.bitmap.close();}}};
  for(let t=resumeAt;t<end;){
   // 확정 범위 WINDOW초에 TAIL초를 더 보낸다. 다음 구간은 저장한 마지막 발화 끝에서 시작한다(window.js).
   checkCancel();let span=Math.min(end-t,WINDOW+TAIL),w;
   while(true){try{w=await retryMedia(()=>fetchWindow(src,mp4,t,t+span,{slideEvery:2,signal,maxBytes:MAX_WINDOW_BYTES}),signal);break;}catch(e){if(e.code!=='PREFETCH_LIMIT'||span<=5)throw e;span/=2;}}
   const final=span===end-t,aEnd=final?end:t+span;
   checkCancel();const audio=remuxAudioM4a(mp4,w.audio);
   await status(contentId,{step:'Groq 받아쓰기 '+mmss(t)+'~'+mmss(aEnd)});
   const result=await abortable(bg('transcribeAudio',{contentId,audioB64:audioBase64(audio.bytes),offset:audio.offset,duration:audio.duration}),signal);
   transientFails=0;
   checkCancel();
   if(!Array.isArray(result.segments))throw new Error('받아쓰기 응답 형식 오류');
   // HTML에 표시할 모델명은 연결 프로그램이 실제로 쓴 값을 따른다(MODEL은 응답 전 표시용 기본값).
   if(typeof result.model==='string'&&/^[\w.-]{1,60}$/.test(result.model))lec.asrModel=result.model;
   const {segs,next}=commitWindow(result.segments,{t,aEnd,final});lastGroqAt=Date.now();
   await recheckNumbers({contentId,mp4,audio:w.audio,segs,signal});checkCancel();
   await store.putMany('segments',segs.map(s=>({contentId,...s})));checkCancel();
   // 다음 시작 이후의 키프레임은 다음 구간에서 다시 받아 처리한다(슬라이드 중복 방지).
   try{await decodeKeyframes(mp4,w.keyframes.filter(k=>final||k.ts<next),{signal,onFrame:async frame=>{checkCancel();await saveSlides(det.push([frame]));}});}
   catch(e){if(signal.aborted||e.paused)throw e;skippedVideo.push(mmss(t)+'~'+mmss(next));}
   checkCancel();if(final)await saveSlides(det.finish(end));
   const checkpoint=det.checkpoint(next);
   if(checkpoint){const blob=await toJpeg(checkpoint.bitmap,{maxWidth:1280});checkCancel();await store.putMany('slides',[{contentId,start:checkpoint.start,end:next,blob,pending:true}]);}
   lec.progressSec=next;await store.put('lectures',lec);checkCancel();
   await status(contentId,{state:'running',progress:next/end,step:'Groq 받아쓰기 '+Math.round(next/end*100)+'%',preview:segs.slice(-2).map(s=>mmss(s.start)+' '+s.text).join('\n').slice(0,400),slides:slideCount});t=next;
  }
  checkCancel();lec.state='done';await store.put('lectures',lec);checkCancel();
  await status(contentId,{state:'done',progress:1,step:skippedVideo.length?'완료 · 일부 구간 슬라이드 없음('+skippedVideo.slice(0,3).join(', ')+')':'완료'});
 }finally{controller.abort();det?.dispose();if(activeAbort===controller)activeAbort=null;}
}
// 숫자가 든 발화만 앞뒤 PAD초를 붙여 다시 받아쓴다(numcheck.js). 분당 요청 한도를 넘지 않게 간격을 두고,
// 실패해도 받아쓰기는 계속하며 그 발화의 확인만 생략한다(중지는 그대로 전달).
async function recheckNumbers({contentId,mp4,audio,segs,signal}){
 let count=0;
 for(const s of segs){
  if(count>=MAX_PER_WINDOW||!numbersIn(s.text).length)continue;
  const samples=audio.filter(a=>a.ts+a.dur>s.start-PAD&&a.ts<s.end+PAD);
  if(!samples.length)continue;count++;
  try{
   await abortable(new Promise(r=>setTimeout(r,Math.max(0,lastGroqAt+MIN_GAP_MS-Date.now()))),signal);
   const clip=remuxAudioM4a(mp4,samples);
   const r=await abortable(bg('transcribeAudio',{contentId,audioB64:audioBase64(clip.bytes),offset:clip.offset,duration:clip.duration}),signal);
   const mismatch=Array.isArray(r.segments)?numberMismatch(s,r.segments):null;
   if(mismatch)s.numberCheck=mismatch.alt.slice(0,200);
  }catch(e){if(signal.aborted||e.paused||e.code==='ABORTED')throw e;}
  finally{lastGroqAt=Date.now();}
 }
}
async function retryMedia(fn,signal){for(let attempt=0;;attempt++){if(signal.aborted)throw pausedError();try{return await fn();}catch(e){if(signal.aborted||e.paused)throw pausedError();if(attempt||e.code==='PREFETCH_LIMIT')throw e;await abortable(new Promise(r=>setTimeout(r,1500)),signal);}}}
function scheduleQuota(){clearTimeout(retryTimer);retryTimer=setTimeout(()=>{if(Date.now()<retryAt){scheduleQuota();return;}waiting=null;retryAt=0;pump();},Math.min(2147483647,Math.max(1,retryAt-Date.now())));}
async function pump(){
 if(running||waiting||!queue.length)return;running=queue.shift();
 try{await run(running);}catch(e){
  // ABORTED: 백그라운드가 사용자 중지로 끊은 Groq 요청. 메시지 순서와 관계없이 '일시정지'로 본다.
  const stopped=!!e.paused||e.code==='ABORTED'||cancelled.has(running.contentId);cancelled.delete(running.contentId);
  // 강의 영상 서버(kwcommons)에 닿지 못한 경우: 네트워크 오류(TypeError: Failed to fetch)나 5xx. 404 등은 다시 해도 같아 제외.
  // 'fetchImpl is not a function' 같은 코드 오류까지 재시도하지 않도록 브라우저의 네트워크 오류 문구만 본다(독립 검토 지적).
  const mediaNet=!e.code&&((e.name==='TypeError'&&/^(Failed to fetch|NetworkError|network error|Load failed)/i.test(e.message))||/^HTTP (5\d\d|408) /.test(e.message));
  const transient=['GROQ_TRANSIENT','NATIVE_TIMEOUT'].includes(e.code)||mediaNet,retryable=!stopped&&transient&&transientFails<TRANSIENT_DELAYS.length;
  // 한 강의가 재시도를 다 쓰면 다음 강의는 처음부터 다시 센다(전에는 다음 강의가 곧바로 오류가 됐다).
  if(transient&&!retryable)transientFails=0;
  const held=!stopped&&(e.code==='GROQ_RATE_LIMIT'||['GROQ_AUTH','GROQ_TRANSIENT','GROQ_MODEL_UNAVAILABLE','NATIVE_TIMEOUT'].includes(e.code)||retryable||/네이티브 호스트|연결 프로그램|Native host/i.test(e.message));
  if(mediaNet&&!retryable&&!stopped)e=new Error('강의 영상 서버에 계속 연결되지 않아요. 인터넷을 확인한 뒤 다시 시도를 눌러 주세요. ('+String(e.message).slice(0,80)+')');
  // 영상 주소는 처음 처리할 때 저장해 다시 시도에도 그대로 쓴다. 학교가 영상을 바꾸면 기록을 지워야 새 주소를 읽는다.
  const gone=!e.code&&/^HTTP (403|404|410) /.exec(e.message);
  if(gone&&!stopped)e=new Error('강의 영상을 받지 못했어요 ('+gone[0].trim()+'). KLAS에서 강의가 재생되는지 확인하고, 학교에서 영상을 바꿨다면 기록 삭제 후 지금 요약을 눌러 주세요.');
  if(held){queue.unshift(running);
   waiting=e.code==='GROQ_RATE_LIMIT'?'rate':retryable?'retry':'connection';
   retryAt=waiting==='rate'?Math.max(Date.now()+1000,Number(e.retryAt)||Date.now()+60000):waiting==='retry'?Date.now()+TRANSIENT_DELAYS[transientFails++]:0;
   const step=waiting==='rate'?'Groq 한도 대기 · '+whenText(retryAt)+' 이후 자동 재개 (Chrome을 켜 두세요)'
    :waiting==='retry'?(mediaNet?'강의 영상 서버':'Groq')+' 연결이 잠시 안 돼요 · '+whenText(retryAt)+' 자동 재시도 (인터넷 연결 확인, Chrome을 켜 두세요)'
    :['GROQ_TRANSIENT','NATIVE_TIMEOUT'].includes(e.code)?'Groq에 계속 연결되지 않아요 · 인터넷을 확인한 뒤 설정에서 연결 테스트·대기 재개를 눌러 주세요.'
    :CONNECTION_STEP;
   await status(running.contentId,{state:'queued',error:null,step});if(retryAt)scheduleQuota();
  }else{const lec=await store.get('lectures',running.contentId);if(lec)await store.put('lectures',{...lec,state:stopped?'paused':'error',error:stopped?null:String(e.message||e)});
   await status(running.contentId,stopped?{state:'paused',step:'일시정지'}:{state:'error',step:'오류',error:String(e.message||e).slice(0,300)});}
 }finally{running=null;if(queue.length&&!waiting)pump();}
}

async function loadGroups(contentId) {
  const [lecture, slides, segments] = await Promise.all([
    store.get('lectures', contentId), store.byLecture('slides', contentId), store.byLecture('segments', contentId),
  ]);
  if (!lecture || lecture.state !== 'done') throw new Error('아직 받아쓰기가 끝나지 않았습니다.');
  return { lecture, slides, segments };
}

const handlers = {
  async ping(){return {provider:'groq'};},
  async playerAlive(){return {};},
  async jobs(){return {running:running?.contentId??null,queued:queue.map(j=>j.contentId),waiting, retryAt:retryAt||null};},
  async pauseQueue(){waiting='connection';clearTimeout(retryTimer);retryAt=0;transientFails=0;
    if(running){cancelled.add(running.contentId);activeAbort?.abort();bg('cancelAudio',{contentId:running.contentId}).catch(()=>{});}
    // 재시도·한도 대기 중이던 첫 강의에 지난 'HH:MM 자동 재시도' 안내가 남지 않게 한다.
    else if(queue.length)await status(queue[0].contentId,{state:'queued',step:CONNECTION_STEP}).catch(()=>{});
    return {};},
  async resumeQueue(){if(waiting==='rate'&&Date.now()<retryAt)return {waiting:true,retryAt};waiting=null;retryAt=0;transientFails=0;clearTimeout(retryTimer);pump();return {};},
  async lecture({contentId}){return {item:await store.get('lectures',contentId)};},
  async contentTitle({contentId}){return {title:await loadContentTitle(createSource(),contentId)};},
  async getSummary({contentId}){return {item:await store.get('summaries',contentId)};},
  async saveSummary({contentId,item}){await store.put('summaries',{...item,contentId});return {};},
  async enqueue({contentId,meta,manual=false}){
    // 학생이 직접 누른 '지금 요약'·'다시 시도'는 연결·재시도 대기를 푼다. 전에는 키를 지웠다 다시 넣고 다시 시도해도
    // 대기열이 계속 멈춰 있었다(독립 검토 지적). Groq 한도 대기는 풀지 않는다.
    if(manual&&['connection','retry'].includes(waiting)){waiting=null;retryAt=0;transientFails=0;clearTimeout(retryTimer);}
    if(running?.contentId===contentId||queue.some(j=>j.contentId===contentId)){pump();return {queued:true};}
    cancelled.delete(contentId);queue.push({contentId,meta});await status(contentId,{state:'queued',step:'대기 중'});pump();return {queued:true};
  },
  async cancel({contentId}){
    const i=queue.findIndex(j=>j.contentId===contentId);
    if(i>=0){queue.splice(i,1);await status(contentId,{state:'paused',step:'일시정지'});
      if(!queue.length||(i===0&&waiting==='retry')){clearTimeout(retryTimer);waiting=null;retryAt=0;transientFails=0;pump();}
      return {found:true};}
    if(running?.contentId===contentId){cancelled.add(contentId);activeAbort?.abort();bg('cancelAudio',{contentId}).catch(()=>{});return {found:true};}
    return {found:false};
  },
  async pack({ contentId, preset, provider }) {
    const { lecture, slides, segments } = await loadGroups(contentId);
    const pack = await buildPack({ lecture, slides, segments, preset, provider, toJpeg });
    return { ...pack, title: lecture.title };
  },
  async report({ contentId, summary, meta, asText = false }) {
    const { lecture, slides, segments } = await loadGroups(contentId);
    const groups = groupBySlide(slides, segments);
    const html = await buildReport({ lecture, groups, summary, meta: { ...meta, asrModel: lecture.asrModel || '기존 받아쓰기', extensionId: chrome.runtime.id } });
    // 설정한 저장 폴더에 쓸 때는 연결 프로그램에 넘길 HTML 글 자체가 필요하다(서비스 워커는 Blob 주소를 만들 수 없다).
    if (asText) return { html, title: lecture.title };
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    return { url, title: lecture.title };
  },
  async list() {
    return { items: await store.allLectures() };
  },
  async remove({ contentId }) {
    if (running?.contentId === contentId || queue.some(j => j.contentId === contentId)) throw new Error('받아쓰기가 멈춘 뒤 삭제할 수 있습니다. 잠시 후 다시 시도하세요.');
    await store.deleteLecture(contentId);
    return { ok: true };
  },
};

// 확장 내부(background)에서 온 메시지만 받는다. 콘텐츠 스크립트(탭에서 온 메시지)는 거부한다(레드팀 R3).
const SELF = chrome.runtime.getURL('');
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.target !== 'offscreen') return;
  if (sender.id !== chrome.runtime.id || sender.tab || !String(sender.url || '').startsWith(SELF)) return;
  if (!Object.hasOwn(handlers, msg.cmd)) return;
  if (msg.contentId !== undefined && !/^[0-9a-f]{8,32}$/i.test(String(msg.contentId))) { reply({ ok: false, error: 'bad contentId' }); return; }
  const h = handlers[msg.cmd];
  h(msg).then((r) => reply({ ok: true, ...r }), (e) => reply({ ok: false, error: String(e.message || e),code:e.code,retryAt:e.retryAt }));
  return true;
});
