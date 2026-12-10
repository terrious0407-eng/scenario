# Scenario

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
