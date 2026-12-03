# Chrome 웹스토어 제출 안내

클라스노트(klasnote) 확장을 Chrome 웹스토어에 올릴 때 쓰는 메모예요. 대시보드 입력칸에 그대로 붙여 넣을 수 있게 정리했어요.

- 스토어 ZIP: `node scripts/vendor.mjs`(최초 1회) → `node scripts/build-store.mjs` → `store/out/klasnote-<버전>-webstore.zip`
- 아이콘: `extension/icons/` (원본 `store/icon.svg`, `store/icon-16.svg`)
- 스크린샷 1280x800: `store/images/screenshot-*.png`
- 작은 프로모션 타일 440x280: `store/images/promo-small-440x280.png`
- 개인정보 처리방침: `docs/privacy.html` → https://thisismycosmos.github.io/klasnote/privacy.html

> GitHub Pages가 켜져 있어야 위 처리방침 URL과 다운로드 페이지가 열려요.
> 저장소 Settings → Pages → Deploy from a branch → `main` + `/docs` → Save.

## 1. 제출 순서

1. https://chrome.google.com/webstore/devconsole 에서 개발자 등록을 해요. 등록비 5달러를 한 번 내요.
2. **새 항목**을 누르고 스토어 ZIP을 올려요. 바로 제출하지 말고 **초안**으로 둬요.
3. 대시보드에 나온 **항목 ID**(32자 소문자)를 복사해요.
4. 그 ID를 `scripts/platform.mjs`의 `STORE_EXTENSION_ID`에 넣고 `npm test`를 돌린 뒤, 학생용 설치 ZIP(`node scripts/build-package.mjs`)을 다시 만들어 배포해요. 연결 프로그램이 스토어판 확장의 연결을 받아 주려면 이 ID가 들어간 설치본이 필요해요.
5. 아래 2~8번 내용을 각 탭에 채워요(스토어 등록정보, 개인정보 보호, 배포).
6. **검토를 위해 제출**을 눌러요.

## 2. 스토어 등록정보

| 칸 | 내용 |
| --- | --- |
| 이름 | `klasnote` (manifest에서 자동으로 들어가요) |
| 요약 | manifest의 description 그대로: 광운대 KLAS 온라인 강의를 Groq로 받아쓰고, 본인 Claude/Codex 계정으로 요약 노트를 만드는 비공식 복습 도구입니다. |
| 카테고리 | 교육(Education) |
| 언어 | 한국어 |
| 홈페이지 URL | https://thisismycosmos.github.io/klasnote/ |
| 지원 URL | https://github.com/thisismycosmos/klasnote/issues |

### 자세한 설명

```
클라스노트(klasnote)는 광운대학교 KLAS에서 본인이 수강 중인 온라인 강의를 받아쓰고 요약 노트로 정리해 주는 개인 복습용 도구예요.

※ 광운대학교와 관계없는 비공식 도구예요.
※ 이 확장만으로는 동작하지 않아요. 다운로드 페이지(https://thisismycosmos.github.io/klasnote/)에서 연결 프로그램을 함께 설치해야 해요.

할 수 있는 일
• KLAS 온라인 강의 목록에서 강의별 처리 상태를 보여 줘요.
• 강의 음성을 본인의 Groq API 키로 받아써요. 처음 쓸 때 음성 전송에 동의해야 보내요.
• 강의 슬라이드를 장면이 바뀔 때마다 사진으로 모아요.
• 원하면 본인 PC의 Claude Code 또는 Codex 계정으로 요약 노트를 만들어요. 보내기 전에 확인 화면에서 직접 확인해야 해요.
• 결과는 HTML 파일 하나로 저장돼요.

개인정보
• 개발자 서버, 분석 도구, 광고가 없어요. 개발자에게는 아무것도 보내지 않아요.
• 영상 파일은 저장하지 않아요. KLAS 아이디·비밀번호·성적·출석 정보는 읽지 않고, 출석·진도에도 손대지 않아요.
• 자세한 내용: https://thisismycosmos.github.io/klasnote/privacy.html

본인이 수강 중인 강의를 본인만 복습하는 데 쓰세요. 결과물을 다른 사람에게 나눠 주지 마세요.
설치·사용 영상: https://youtu.be/uhqojIw3CjQ
```

## 3. 단일 목적(Single purpose)

```
klasnote helps a Kwangwoon University student review the online lectures they are enrolled in on KLAS: it transcribes a lecture the student opens, collects its slides, and builds a personal study note (HTML) from them.
```

## 4. 권한 사용 이유(Permission justification)

| 권한 | 입력할 내용 |
| --- | --- |
| storage | Stores the user's settings, consent choices, per-lecture processing status, and the transcripts, slide images and summaries the user created, so they persist on the user's own PC. |
| unlimitedStorage | Transcripts and slide images of a full lecture (often 50–100 images) exceed the default storage quota. They are kept locally only, and the user can delete them from the side panel or settings. |
| offscreen | An offscreen document parses the lecture's content XML (DOM_PARSER) and builds compressed audio segments and slide image blobs (BLOBS), which a service worker cannot do. |
| nativeMessaging | Talks to the klasnote companion program the user installs from the download page. It sends audio segments to Groq with the user's own API key, keeps that key out of extension storage, runs the user's local Claude Code / Codex for summaries, and writes the HTML note to the folder the user picks. |
| downloads | Saves the finished HTML study note to the user's Downloads folder and opens/shows it when the user clicks the saved note. |
| sidePanel | The main UI: a side panel next to the KLAS lecture page shows progress, results and settings for the lecture being processed. |
| Host: `https://kwcommons.kw.ac.kr/*` | kwcommons.kw.ac.kr is the university's lecture media server. The extension reads the content info and the audio/keyframe ranges of the lecture the user opened, to transcribe it and capture slides. Video files are not saved. |
| Content scripts on `klas.kw.ac.kr` | On KLAS pages, adds a small klasnote status button that opens the side panel. On the online lecture list page, reads course names, weeks, lecture titles, study periods and progress to show each lecture's processing status. It does not read login credentials, grades or attendance and never changes attendance or progress. (The kwcommons.kw.ac.kr content script only reads the lecture ID from the player URL so the panel knows which lecture is open; it never touches playback, progress or attendance.) |

## 5. 원격 코드(Remote code)

**No, I am not using remote code.** 모든 JS는 패키지 안에 있고(mp4box 포함, `licenses/`에 라이선스), `eval`이나 외부 스크립트 로드가 없어요. manifest CSP도 `script-src 'self'`예요.

## 6. 데이터 사용 공개(Data usage)

수집하는 데이터 종류에 다음 둘만 체크해요.

- **웹사이트 콘텐츠(Website content)**: 강의 목록 정보, 강의 음성 구간, 슬라이드 이미지, 받아쓴 글, 요약.
- **인증 정보(Authentication information)**: 사용자가 넣는 Groq API 키. 연결 프로그램 폴더에만 저장하고 Groq 호출에만 써요.

그 밖의 항목(개인 식별 정보, 건강, 금융, 위치, 웹 기록, 사용자 활동 등)은 체크하지 않아요.

아래 세 가지 인증에 모두 체크해요.

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

> Groq·Anthropic·OpenAI로 가는 전송은 사용자가 동의·확인한 뒤 사용자 본인 계정으로 일어나고, 단일 목적(받아쓰기·요약)에 꼭 필요한 전송이라 "approved use cases"에 해당해요. 처리방침에도 그렇게 적혀 있어요.

## 7. 개인정보 처리방침 URL

https://thisismycosmos.github.io/klasnote/privacy.html

## 8. 검토자 테스트 안내(Test instructions)

```
This extension only works for students of Kwangwoon University, on the KLAS learning system (klas.kw.ac.kr), and needs:
1. A KLAS student account enrolled in at least one course with online lectures. We cannot share a student account, because KLAS accounts are personal university accounts.
2. The klasnote companion program (native messaging host), installed from https://thisismycosmos.github.io/klasnote/ (Windows/macOS). Without it, the side panel shows a Korean message asking the user to install it.
3. The user's own Groq API key for transcription. Claude Code or Codex is optional (for AI summaries).

A full walkthrough of installation and use is in this video: https://youtu.be/uhqojIw3CjQ
Privacy policy: https://thisismycosmos.github.io/klasnote/privacy.html
Source code: https://github.com/thisismycosmos/klasnote
```

## 9. 배포(Distribution)

- 공개 범위: **공개(Public)**. 검색에 노출돼야 학생들이 찾을 수 있어요. 처음에 조심하려면 **비공개 링크(Unlisted)**로 시작해도 돼요.
- 지역: **대한민국(South Korea)** 한 곳.
- 가격: 무료.

## 10. 검토에서 걸릴 수 있는 점

- **대학·KLAS 이름 사용**: 이름과 설명에 "광운대", "KLAS"가 들어가 사칭·상표 문제로 볼 수 있어요. 요약·설명·처리방침에 "비공식, 광운대학교와 관계없음"을 계속 적어 두었고, 아이콘·화면에 학교 로고를 쓰지 않아요. 거절되면 요약에서 학교 이름을 빼고 "KLAS 온라인 강의"만 남기는 쪽으로 고쳐요.
- **저작권 있는 강의 콘텐츠**: 강의 내용을 받아쓰고 슬라이드를 모으기 때문에 저작권 문제로 볼 수 있어요. 영상 파일은 저장하지 않고, 본인이 수강 중인 강의를 본인 복습용으로만 쓰라고 안내해요. 결과물 공유 금지도 설명에 적었어요.
- **연결 프로그램 필요**: 확장만으로 동작하지 않아 "기능이 없다(minimum functionality)"로 보거나 테스트를 못 해서 거절할 수 있어요. 검토자 안내에 이유·설치 경로·영상을 적었고, 연결 프로그램이 없을 때 한국어 안내가 뜨게 했어요.
- 거절 메일이 오면 사유 문장을 그대로 보관하고, 고친 뒤 다시 제출해요.
