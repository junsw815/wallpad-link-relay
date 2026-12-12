# 월패드 링크 중계 서버 — 배포 전 검증본

월패드 링크(Wallpad Link)는 별도의 스마트홈 허브 없이 월패드를 직접 연결하고 원격으로 제어하는 프로젝트입니다. 이 저장소는 집마다 독립된 Cloudflare 중계 서버를 만들기 위한 템플릿입니다. 실제 도어벨과 장시간 연결, 새 계정에서 원클릭 설치는 아직 확인하지 않았습니다.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fjunsw815%2Fwallpad-link-relay)

## 시작하기

1. Cloudflare와 GitHub 계정을 준비하고 각각 로그인합니다.
2. 공개 템플릿 저장소의 **Deploy to Cloudflare** 버튼을 누릅니다. Cloudflare가 사용자 계정에 복사본과 Worker, 필요한 Durable Object를 만듭니다.
3. Worker 이름을 확인하고 `SETUP_SECRET`에 다른 집과 공유하지 않는 추측하기 어려운 초기 설정용 비밀번호를 입력한 뒤 배포합니다. 이 비밀번호는 인터넷에 공개된 설정 화면의 선점 방지용입니다. 값이 없거나 예시 값이면 서버가 동작하지 않습니다.
4. 배포가 끝나면 생성된 Worker 주소의 `/setup`을 엽니다. 같은 `SETUP_SECRET`과 사용할 웹 아이디·비밀번호를 입력합니다. 완료 화면에 중계 주소와 기기 토큰이 표시됩니다. 이후 웹 화면에 로그인하세요.
5. 로그인 후 기기 연결 정보에서 월패드와 도어벨 중 맞는 역할을 선택하고 표시된 중계 URL과 토큰을 각 기기의 로컬 웹 설정에 입력합니다. 두 기기의 토큰은 서로 다릅니다. 변경된 연결 정보를 저장하면 기기가 재시작됩니다. 자동 재시작을 지원하지 않는 이전 펌웨어라면 저장 후 기기를 직접 재시작하세요.
6. 로컬 접속과 중계 접속에서 각각 기기 상태를 확인합니다. 복구 코드와 초기 설정용 비밀번호는 안전한 곳에 보관하세요.

이 템플릿에는 실제 계정, 장치 토큰, OTA 키나 인증서 개인키를 포함하지 않습니다. [Cloudflare 배포 버튼 안내](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
