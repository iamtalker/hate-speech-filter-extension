(function () {
  const STORAGE_KEY = "hsfSettings";

  const BLOCK_SELECTOR = "p, li, div, span, a, td, th, blockquote, h1, h2, h3, h4, h5, h6, article, dd, dt";

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function buildRegex(words) {
    const list = (words || []).filter(Boolean);
    if (!list.length) return null;
    return new RegExp(list.map(escapeRegex).join("|"), "i");
  }

  function compileRules(settings) {
    const rules = [];
    for (const cat of settings.categories) {
      if (!cat.enabled) continue;
      const explicit = buildRegex(cat.explicitSlurs);
      const group = buildRegex(cat.groupTerms);
      const ambiguous = buildRegex(cat.ambiguousSlurs);
      if (!explicit && !(group && ambiguous)) continue;
      rules.push({ label: cat.label, explicit, group, ambiguous });
    }
    return rules;
  }

  function testMatch(text, rules) {
    for (const r of rules) {
      if (r.explicit && r.explicit.test(text)) return r;
      if (r.group && r.ambiguous && r.group.test(text) && r.ambiguous.test(text)) return r;
    }
    return null;
  }

  // 자기 자신에게 직접 딸린(자식 요소가 아닌) 텍스트 노드가 있는지 확인한다.
  function hasOwnText(el) {
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.nodeValue.trim().length > 0) return true;
    }
    return false;
  }

  // 검사 대상으로 삼을 "리프 블록"인지 판단한다.
  // 내부에 다른 블록 요소(span, a 등)가 있어도, 그것과 별개로 자기 자신 소유의
  // 텍스트가 있다면(예: <a class="title"><span>[짤방]</span>제목 텍스트</a>의
  // "제목 텍스트" 부분) 통째로 검사해야 그 텍스트가 누락되지 않는다.
  function isLeafBlock(el) {
    return !el.querySelector(BLOCK_SELECTOR) || hasOwnText(el);
  }

  function isInIgnoredContext(el) {
    return !!el.closest("script, style, textarea, input, [contenteditable], .hsf-badge, .hsf-inner");
  }

  const MAX_TEXT_LENGTH = 4000;

  function applyBlur(el, rule, mode) {
    if (el.dataset.hsfBlurred) return;

    if (mode === "remove") {
      el.classList.add("hsf-removed");
      el.dataset.hsfBlurred = "1";
      return;
    }

    wrapNodes([...el.childNodes], rule, mode);
    el.dataset.hsfBlurred = "1";
  }

  // 나란히 있는 노드들을 .hsf-inner로 감싸 가리고, 그 앞에 배지를 붙인다. ("remove"면 배지 없이 숨긴다)
  function wrapNodes(nodes, rule, mode) {
    if (!nodes.length) return;
    const inner = document.createElement("span");
    inner.dataset.hsfProcessed = "1";
    nodes[0].before(inner);

    if (mode === "remove") {
      inner.className = "hsf-inner hsf-removed";
      inner.append(...nodes);
      return;
    }

    const hiddenClass = mode === "hide" ? "hsf-hidden-full" : "hsf-hidden-content";
    inner.className = "hsf-inner " + hiddenClass;
    inner.append(...nodes);

    const badge = document.createElement("span");
    badge.className = "hsf-badge";
    badge.dataset.hsfProcessed = "1";
    badge.textContent = "🙈 혐오표현 감지(" + rule.label + ") · 클릭하여 보기";
    badge.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      const hidden = inner.classList.toggle(hiddenClass);
      badge.classList.toggle("hsf-badge-active", !hidden);
    });

    inner.before(badge);
  }

  // 자식 노드를 <br> 기준으로 나눈다. breaks는 그 줄 뒤에 이어지는 <br>(과 그 사이 공백)이다.
  function splitLines(el) {
    const lines = [];
    let line = { nodes: [], breaks: [] };
    for (const node of el.childNodes) {
      const isBreak = node.nodeName === "BR";
      const isSpace = node.nodeType === 3 && !node.nodeValue.trim();
      if (isBreak || (isSpace && line.breaks.length)) {
        line.breaks.push(node);
        continue;
      }
      if (line.breaks.length) {
        lines.push(line);
        line = { nodes: [], breaks: [] };
      }
      line.nodes.push(node);
    }
    lines.push(line);
    return lines;
  }

  // 이미 가린 부분과 배지를 뺀 글자
  function visibleText(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || node.matches("script, style, textarea, [contenteditable], .hsf-inner, .hsf-badge")) return "";
    if (!node.querySelector(".hsf-inner")) return node.innerText || node.textContent || "";
    return [...node.childNodes].map(visibleText).join("");
  }

  // <br>로 줄을 나눈 요소는 걸린 줄만 가린다.
  // <b>첫 줄<br>둘째 줄</b>처럼 <br>이 더 안쪽에 있으면 안쪽 요소로 들어가서 나눈다.
  function applyToLines(el, rules, mode) {
    const nested = [];
    const hits = [];
    const check = (nodes, breaks) => {
      const text = nodes.map(visibleText).join("").trim();
      if (text.length < 2 || text.length > MAX_TEXT_LENGTH) return;
      const rule = testMatch(text, rules);
      // 완전 삭제일 때는 뒤따르는 줄바꿈도 함께 숨겨서 빈 줄이 남지 않게 한다.
      if (rule) hits.push({ nodes: mode === "remove" ? [...nodes, ...breaks] : nodes, rule });
    };

    for (const line of splitLines(el)) {
      let run = [];
      for (const node of line.nodes) {
        if (node.nodeType === 1 && node.querySelector("br")) {
          check(run, []);
          run = [];
          nested.push(node);
        } else {
          run.push(node);
        }
      }
      check(run, line.breaks);
    }

    for (const { nodes, rule } of hits) wrapNodes(nodes, rule, mode);
    for (const child of nested) {
      if (!isInIgnoredContext(child)) applyToLines(child, rules, mode);
    }
  }

  function scan(root, rules, mode) {
    if (!root || !root.querySelectorAll) return;
    const candidates = root.matches && root.matches(BLOCK_SELECTOR) ? [root] : [];
    candidates.push(...root.querySelectorAll(BLOCK_SELECTOR));

    for (const el of candidates) {
      if (el.dataset.hsfProcessed) continue;
      if (!isLeafBlock(el)) continue;
      if (isInIgnoredContext(el)) continue;

      el.dataset.hsfProcessed = "1";
      if (el.querySelector("br")) {
        applyToLines(el, rules, mode);
        continue;
      }

      const text = (el.innerText || el.textContent || "").trim();
      if (text.length < 2 || text.length > MAX_TEXT_LENGTH) continue;

      const rule = testMatch(text, rules);
      if (rule) applyBlur(el, rule, mode);
    }
  }

  // 링크/닉네임이 속한 "목록의 한 줄"을 찾는다. 레이아웃용 표처럼 너무 큰 덩어리면 null.
  const MAX_ROW_LINKS = 20;
  function findRow(el) {
    const row = el.closest("tr, li, article");
    if (!row || row.querySelectorAll("a[href]").length > MAX_ROW_LINKS) return null;
    return row;
  }

  // 닉네임·게시판 이름은 strong/em 같은 인라인 태그에 들어 있는 경우도 많다.
  const NAME_SELECTOR = BLOCK_SELECTOR + ", strong, b, em, font, label";

  // 비교할 때는 앞뒤 대괄호/괄호와 공백, 대소문자를 무시한다. (예: "[러갤]" = "러갤")
  function normalizeName(text) {
    return text.trim().replace(/^[\[(【]+|[\])】]+$/g, "").trim().toLowerCase();
  }

  function hideRow(row) {
    row.classList.add("hsf-removed");
  }

  // 차단한 게시판으로 가는 링크, 차단한 닉네임이 적힌 요소가 있으면 그 줄을 통째로 숨긴다.
  // final이 false인 동안은 아직 로딩 중이라 글자가 덜 들어왔을 수 있어서, 닉네임 검사 완료 표시를 하지 않는다.
  function scanBlocked(root, blockedPages, nicknames, final) {
    if (!root || !root.querySelectorAll) return;

    if (blockedPages.length) {
      const links = root.matches && root.matches("a[href]") ? [root] : [];
      links.push(...root.querySelectorAll("a[href]"));
      for (const a of links) {
        if (a.dataset.hsfLinkChecked) continue;
        a.dataset.hsfLinkChecked = "1";
        let url;
        try { url = new URL(a.href, location.href); } catch (e) { continue; }
        if (!HSF_isUrlBlocked(url, blockedPages)) continue;
        hideRow(findRow(a) || a);
      }
    }

    if (nicknames.size) {
      const els = root.matches && root.matches(NAME_SELECTOR) ? [root] : [];
      els.push(...root.querySelectorAll(NAME_SELECTOR));
      for (const el of els) {
        if (el.dataset.hsfNickChecked || el.children.length > 2) continue;
        if (final) el.dataset.hsfNickChecked = "1";
        if (!nicknames.has(normalizeName(el.textContent || ""))) continue;
        const row = findRow(el);
        if (row) hideRow(row);
      }
    }
  }

  // 차단한 페이지에 직접 들어왔을 때 화면 전체를 덮는다. "그래도 보기"로 이번 한 번만 열 수 있다.
  function showPageBlock() {
    const cover = document.createElement("div");
    cover.className = "hsf-page-block";
    cover.dataset.hsfProcessed = "1";
    const box = document.createElement("div");
    const msg = document.createElement("p");
    msg.textContent = "🙈 차단한 페이지입니다.";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "그래도 보기";
    btn.addEventListener("click", () => cover.remove());
    box.appendChild(msg);
    box.appendChild(btn);
    cover.appendChild(box);
    document.documentElement.appendChild(cover);
  }

  let observer = null;
  let readyHandler = null;

  // document_start에 실행되므로 페이지가 그려지기 전부터 들어오는 노드를 바로 처리한다.
  // 차단 페이지/닉네임은 로딩 중에도 즉시 숨기고(깜빡임 방지), 혐오표현 검사는
  // 글자가 다 들어온 뒤(DOMContentLoaded)부터 한다.
  function start(settings) {
    if (!settings.enabled) return;
    const rules = compileRules(settings);
    const blockedPages = settings.blockedPages;
    const nicknames = new Set(settings.blockedNicknames.map(normalizeName));
    const hasBlocking = blockedPages.length > 0 || nicknames.size > 0;
    if (!rules.length && !hasBlocking) return;
    const mode = settings.displayMode;

    if (HSF_isUrlBlocked(location, blockedPages)) showPageBlock();

    let domReady = document.readyState !== "loading";

    function scanAll(root) {
      if (hasBlocking) scanBlocked(root, blockedPages, nicknames, domReady);
      if (domReady && rules.length) scan(root, rules, mode);
    }

    if (document.documentElement) scanAll(document.documentElement);

    // 이미 검사한 요소의 글자가 나중에 바뀌면(React 등이 글자만 갈아 끼우는 경우) 검사 완료 표시를 지우고 다시 검사한다.
    // 이미 가린 요소, 이 스크립트가 만든 배지·래퍼 안은 건드리지 않는다.
    function rescanTextOf(textNode) {
      const parent = textNode.parentElement;
      const block = parent && parent.closest(BLOCK_SELECTOR);
      if (!block || block.dataset.hsfBlurred || isInIgnoredContext(block)) return;
      delete block.dataset.hsfProcessed;
      delete block.dataset.hsfNickChecked;
      scanAll(block);
    }

    observer = new MutationObserver((mutations) => {
      for (const mut of mutations) {
        if (mut.type === "characterData") {
          rescanTextOf(mut.target);
          continue;
        }
        for (const node of mut.addedNodes) {
          if (node.nodeType === 1) scanAll(node);
          else if (node.nodeType === 3) rescanTextOf(node);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

    if (!domReady) {
      readyHandler = () => {
        readyHandler = null;
        domReady = true;
        if (document.body) scanAll(document.body);
      };
      document.addEventListener("DOMContentLoaded", readyHandler, { once: true });
    }
  }

  // 이 스크립트가 페이지에 가한 변경(블러 래핑, 숨긴 줄, 페이지 덮개, 표시용 데이터 속성)을 전부 되돌린다.
  function teardown() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (readyHandler) {
      document.removeEventListener("DOMContentLoaded", readyHandler);
      readyHandler = null;
    }
    for (const inner of document.querySelectorAll(".hsf-inner")) {
      const parent = inner.parentNode;
      while (inner.firstChild) parent.insertBefore(inner.firstChild, inner);
      inner.remove();
    }
    document.querySelectorAll(".hsf-badge, .hsf-page-block").forEach((el) => el.remove());
    document.querySelectorAll(".hsf-removed").forEach((el) => el.classList.remove("hsf-removed"));
    document
      .querySelectorAll("[data-hsf-processed], [data-hsf-blurred], [data-hsf-link-checked], [data-hsf-nick-checked]")
      .forEach((el) => {
        delete el.dataset.hsfProcessed;
        delete el.dataset.hsfBlurred;
        delete el.dataset.hsfLinkChecked;
        delete el.dataset.hsfNickChecked;
      });
  }

  function apply(settings) {
    teardown();
    if (HSF_isPageExcluded(location, settings.excludedSites)) return;
    start(settings);
  }

  // 설정은 비동기로 읽어 오기 때문에, 그 사이에 페이지가 먼저 그려지면 차단 대상이 잠깐 보였다가 사라진다.
  // 설정을 읽어 처음 적용할 때까지 페이지 그리기를 잠시 미루고(styles.css의 hsf-pending),
  // 적용이 끝나면 바로 푼다. 설정을 못 읽는 경우에 대비해 일정 시간 뒤에는 무조건 푼다.
  const htmlEl = document.documentElement;
  htmlEl.classList.add("hsf-pending");
  const reveal = () => {
    clearTimeout(revealTimer);
    htmlEl.classList.remove("hsf-pending");
  };
  const revealTimer = setTimeout(reveal, 500);

  chrome.storage.sync.get(STORAGE_KEY, (data) => {
    try {
      apply(HSF_normalizeSettings(data[STORAGE_KEY]));
    } finally {
      reveal();
    }
  });

  // 설정 페이지나 팝업에서 바꾸면(다른 기기에서 동기화된 변경 포함) 열려 있는 페이지에도 바로 적용한다.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[STORAGE_KEY]) {
      apply(HSF_normalizeSettings(changes[STORAGE_KEY].newValue));
    }
  });
})();
