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
