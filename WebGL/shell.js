(() => {
  'use strict';
  const el = (id) => document.getElementById(id);
  const stage = el('unity-container');
  const canvas = el('unity-canvas');
  const probe = el('safe-probe');
  const fullscreen = el('fullscreen');
  const coarse = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const canEnter = (document.fullscreenEnabled && stage.requestFullscreen) ||
    (document.webkitFullscreenEnabled && stage.webkitRequestFullscreen);
  const inFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const bounds = window.HopeSafeArea = {
    left: 0, right: 0, top: 0, bottom: 0, width: 1, height: 1, portrait: false
  };

  let state = 'idle';
  let atMenu = true;
  let instance;
  let progress = 0;
  const config = {
    dataUrl: 'Build/TheHope.data.unityweb?v=1b93b00bf10900ca',
    frameworkUrl: 'Build/TheHope.framework.js.unityweb?v=d88ce3c33291963b',
    codeUrl: 'Build/TheHope.wasm.unityweb?v=bc6a43543dca1a9f',
    streamingAssetsUrl: 'StreamingAssets',
    companyName: 'DefaultCompany',
    productName: 'TheHope',
    productVersion: '1.0',
    // assemble.cjs fingerprints each build file separately. Only that exact
    // content can be reused without a round trip, never rankings or saves.
    cacheControl(url) {
      if (/\.unityweb\?v=[0-9a-f]{16}$/.test(url)) return 'immutable';
      if (/\.(unityweb|bundle)$/.test(url)) return 'must-revalidate';
      return 'no-store';
    },
    matchWebGLToCanvasSize: true,
    devicePixelRatio: 1,
    showBanner(message, type) {
      if (type === 'error') fail(message);
      else console.warn(message);
    }
  };

  function updateButton() {
    const active = inFull();
    fullscreen.hidden = !atMenu || state !== 'ready' || bounds.portrait ||
      (!active && (!canEnter || standalone));
    const label = active ? '退出全屏' : '进入全屏';
    fullscreen.title = label;
    fullscreen.setAttribute('aria-label', label);
    fullscreen.setAttribute('aria-pressed', String(active));
  }

  window.HopeSetGameMenu = (visible) => {
    atMenu = !!visible;
    updateButton();
  };

  function updateOverlay() {
    const error = state === 'error';
    el('curtain').hidden = !error && !bounds.portrait && state === 'ready';
    el('turn').hidden = error || !bounds.portrait;
    el('loading').hidden = error || bounds.portrait || state === 'ready';
    el('failed').hidden = !error;
    canvas.tabIndex = el('curtain').hidden ? 0 : -1;
    updateButton();
  }

  // Keep the drawing buffer under Unity's control. Only resize the CSS container.
  // This also keeps touch coordinates aligned with the DOM rect on high-DPI devices.
  function layout() {
    const vv = window.visualViewport;
    const useVV = vv && Math.abs(vv.scale - 1) < 0.01 && vv.width > 0 && vv.height > 0;
    const width = Math.ceil(useVV ? vv.width : window.innerWidth);
    const height = Math.ceil(useVV ? vv.height : window.innerHeight);
    if (!width || !height) return;
    stage.style.width = width + 'px';
    stage.style.height = height + 'px';
    stage.style.left = (useVV ? Math.round(vv.offsetLeft) : 0) + 'px';
    stage.style.top = (useVV ? Math.round(vv.offsetTop) : 0) + 'px';

    const padding = getComputedStyle(probe);
    // These are edge distances in CSS pixels. The Unity bridge divides horizontal
    // values by width and vertical values by height before using Screen dimensions.
    Object.assign(bounds, {
      width, height, portrait: height > width,
      left: parseFloat(padding.paddingLeft) || 0,
      right: parseFloat(padding.paddingRight) || 0,
      top: parseFloat(padding.paddingTop) || 0,
      bottom: parseFloat(padding.paddingBottom) || 0
    });
    const pixels = coarse ? 2250000 : 4150000;
    config.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2,
      Math.sqrt(pixels / (width * height)), 4096 / Math.max(width, height));
    if (instance) instance.Module.devicePixelRatio = config.devicePixelRatio;
    updateOverlay();
    if (!bounds.portrait && state === 'idle') launch();
  }

  let frame = 0;
  function requestLayout() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; layout(); });
  }
  function settle() {
    requestLayout();
    // Safari may update insets several frames after rotation or restoring a tab.
    setTimeout(requestLayout, 180);
    setTimeout(requestLayout, 650);
  }
  window.addEventListener('resize', requestLayout);
  window.addEventListener('orientationchange', settle);
  window.addEventListener('pageshow', settle);
  document.addEventListener('fullscreenchange', settle);
  document.addEventListener('webkitfullscreenchange', settle);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', requestLayout);
    window.visualViewport.addEventListener('scroll', requestLayout);
  }
  if (window.ResizeObserver) new ResizeObserver(requestLayout).observe(probe);

  fullscreen.addEventListener('click', async () => {
    try {
      if (inFull()) {
        await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } else {
        await (stage.requestFullscreen || stage.webkitRequestFullscreen).call(stage);
      }
    } catch (error) {
      // An embedded browser can deny fullscreen. The viewport layout still works.
      console.warn('浏览器未允许全屏', error);
    }
    canvas.focus({preventScroll: true});
    settle();
  });

  // Unity installs touchstart and mousedown handlers on window. This additional
  // hook resumes that same context on touchend, also after interruptions on iOS.
  function unlock() {
    if (typeof window.HopeResumeAudio !== 'function') return;
    try {
      Promise.resolve(window.HopeResumeAudio()).catch(() => {});
    } catch (_) { /* Retry during the next user gesture. */ }
  }
  for (const event of ['touchend', 'click', 'keydown']) {
    window.addEventListener(event, unlock, {capture: true, passive: true});
  }

  function fail(error) {
    if (state === 'error') return;
    state = 'error';
    console.error(error);
    const detail = String(error);
    el('reason').textContent = location.protocol === 'file:' ?
      '请通过试玩网址打开游戏' : /WebGL [12]|WebGL .*support|WebAssembly .*support/i.test(detail) ?
      '请使用支持 WebGL 2 的浏览器打开' : /memory|allocate/i.test(detail) ?
      '内存不足，请关闭其他标签页后重试' : '加载中断，请检查网络后重试';
    updateOverlay();
  }

  function report(value) {
    if (state === 'error') return;
    const percent = Math.max(progress, Math.min(state === 'ready' ? 100 : 99, Math.floor(value * 100)));
    if (percent === progress) return;
    progress = percent;
    el('phase').textContent = percent >= 90 ? '正在进入营地' : '正在装载行囊';
    el('percent').textContent = percent + '%';
    el('meter').setAttribute('aria-valuenow', String(percent));
    el('meter').firstElementChild.style.transform = 'scaleX(' + percent / 100 + ')';
  }

  function launch() {
    state = 'loading';
    // The Unity loader probes WebGL before starting the network requests. Start
    // new downloads alongside that probe, but never re-fetch a warm UnityCache.
    const bootstrap = [config.codeUrl, config.dataUrl, config.frameworkUrl];
    const warmKey = 'thehope.boot:' + location.pathname;
    try {
      const previous = JSON.parse(localStorage.getItem(warmKey) || '[]');
      for (const url of bootstrap) {
        if (previous.includes(url)) continue;
        const hint = document.createElement('link');
        hint.rel = 'preload';
        hint.as = 'fetch';
        hint.crossOrigin = 'anonymous';
        hint.href = url;
        document.head.appendChild(hint);
      }
    } catch (_) { /* Private mode: the standard Unity loader still works. */ }
    const script = document.createElement('script');
    script.src = 'Build/TheHope.loader.js?v=d7a3ee7acf704a81';
    script.onerror = fail;
    script.onload = async () => {
      try {
        instance = await window.createUnityInstance(canvas, config, report);
        if (state === 'error') return;
        try { localStorage.setItem(warmKey, JSON.stringify(bootstrap)); } catch (_) {}
        state = 'ready';
        report(1);
        layout();
        if (!bounds.portrait) canvas.focus({preventScroll: true});
      } catch (error) {
        fail(error);
      }
    };
    document.body.appendChild(script);
  }

  el('install-tip').hidden = !apple || standalone;
  if (!coarse) el('turn-text').textContent = '请将窗口调整为横向';
  el('retry').addEventListener('click', () => location.reload());
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  layout();
})();
