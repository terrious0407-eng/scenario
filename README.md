# Scenario

## 공통 AI 운영 원칙

설계·개발·배포·운영에 참여하는 AI와 자동화 작업자는 [AGENTS.md](AGENTS.md)의 공통 원칙을 적용합니다. 사용자 지시형 작업의 즉시 실행, 무인 운영, 안정적인 호스트 및 검증된 모듈 로딩, Scenario 공통 엔진 소유권, 부분 복구, 보안 내재화, 단순화, 실운영 결과 검증을 기준으로 합니다. 변경 검토 시 [PR 검토 양식](.github/pull_request_template.md)을 사용합니다. [승인 결정 #22](https://github.com/terrious0407-eng/scenario/issues/22)를 참조하세요.

## 본문 인덱싱

Google Docs 형태의 문단과 중첩 표에서 텍스트 조각을 한 번 인덱싱하고, 같은 문서의 여러 범위를 조회할 수 있습니다. 원본 문서가 바뀌면 인덱스를 다시 만듭니다. 런타임 의존성은 없습니다.

```js
import { indexTextLinkNodes, readIndexedTextLink } from './packages/text-index/src/index.mjs';

const nodes = [{
  paragraph: {
    elements: [{ startIndex: 1, endIndex: 5, textRun: { content: 'A😀한' } }],
  },
}];
const index = indexTextLinkNodes(nodes);
readIndexedTextLink(index, { startIndex: 2, endIndex: 4 }); // '😀'
```

범위는 시작을 포함하고 끝을 제외합니다. 위치는 문서가 제공한 UTF-16 코드 단위 인덱스를 사용하므로 위 예시의 이모지는 두 칸입니다. 조각의 시작·끝 위치가 모두 단조 증가하거나 같으면 이진 검색을 사용합니다. 순서가 맞지 않으면 문서를 순회한 순서로 겹치는 텍스트를 이어 붙입니다.

Node.js 22에서 합성 테스트를 실행합니다.

```sh
node --test packages/text-index/test/index.test.mjs
```

다른 프로젝트에서 채택할 때에는 검토한 40자리 커밋 SHA와 `packages/text-index/src/index.mjs`의 SHA-256을 함께 기록하세요. 범위 단위, 경계 처리 또는 비정렬 입력의 동작이 바뀌면 호환성 변경으로 검토합니다.

## 비공개 작업 시작·조회

Actions → Operations → Run workflow에서 `main`을 선택합니다. `validate`는 비공개 프로젝트의 소스 검증, `p1`은 구조 진단을 요청합니다. 멀티 에이전트 작업에는 비공개 쪽에서 발급받은 일회성 승인 번호를 `approved`로 제출합니다. 기존 이벤트로 시작된 작업도 추적용 승인 번호로 연결할 수 있습니다.

실행 요약에 표시된 번호를 `status`로 다시 제출하면 최신 상태를 확인합니다. 요청 접수와 작업 완료는 별개의 상태입니다. 공개 입력과 요약에는 불투명한 번호와 상태만 사용하세요. 운영자가 설정할 저장소 변수는 비공개 제어 서비스의 HTTPS 주소 `SCENARIO_CONTROL_URL`입니다.

## L2 비공개 실행기

Operations의 `authorize`에는 비공개 제어 서비스에 등록한 UUID를 입력합니다. `ready`가 표시되면 같은 번호로 `approved`를 실행하고 `status`로 결과를 조회합니다. 승인 대상과 실행 인자는 비공개 환경에 보관합니다.

Actions의 **L2 private executor**에서 `main`을 선택합니다. `probe`는 연결을 확인합니다. `analysis`에는 비공개 실행기가 승인한 1회용 UUID를 사용합니다. 두 모드 모두 공개 저장소의 표준 Ubuntu 러너에서 결과를 기다립니다. 비공개 PC는 GitHub로 HTTPS 연결을 시작하며 원고와 모델 구독 세션을 보관합니다.

소유자 계정으로 로그인한 비공개 PC에서 해당 실행의 ID와 UUID로 다음 명령을 한 번 실행합니다. GitHub CLI에는 Scenario 커밋 상태를 기록할 권한이 필요합니다.

```sh
node packages/l2-pilot/outbound.mjs consume RUN_ID TICKET probe
```

실제 분석은 마지막 인수를 `analysis`로 바꾸고, 먼저 `SCENARIO_L2_PRIVATE_ADAPTER`에 승인·독점 실행·모델 호출·원장 검증을 담당하는 비공개 모듈의 절대 경로를 지정합니다. 공개 실행은 독립 분석 3개, 반박 3개, 종합 1개의 저장 결과를 실행기가 대조한 뒤 성공합니다. 실행기가 5분 안에 연결되지 않으면 요청이 만료됩니다. 일부 결과가 있거나 모델 호출 여부가 불명확한 작업은 비공개 원장에서 먼저 대조합니다.
