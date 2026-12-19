(function () {
  const root = document.documentElement;

  root.classList.add("js");
  const language = root.lang;
  const lang = document.querySelector(".lang");
  const menu = document.querySelector(".menu");
  const sections = document.getElementById("sections");

  function showMenu(open) {
    menu.setAttribute("aria-expanded", String(open));
    sections.classList.toggle("open", open);
  }

  menu.addEventListener("click", (event) => {
    showMenu(!sections.classList.contains("open"));
    if (!event.detail && sections.classList.contains("open")) sections.querySelector("a").focus();
  });
  matchMedia("(max-width: 960px)").addEventListener("change", () => showMenu(false));
  document.addEventListener("click", (event) => {
    if (!lang.contains(event.target)) lang.open = false;
    if (!menu.contains(event.target) && sections.classList.contains("open")) showMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (lang.open) {
      lang.open = false;
      lang.querySelector("summary").focus();
    }
    if (sections.classList.contains("open")) {
      showMenu(false);
      menu.focus();
    }
  });
  document.addEventListener("focusin", (event) => {
    if (!lang.contains(event.target)) lang.open = false;
    if (!sections.contains(event.target) && !menu.contains(event.target)) showMenu(false);
  });

  const header = document.querySelector("header");
  const updateHeader = () => header.classList.toggle("scrolled", window.scrollY > 24);
  updateHeader();
  window.addEventListener("scroll", updateHeader, { passive: true });

  // Keep the same section when switching languages. Both guides work without JS.
  const guideLinks = document.querySelectorAll(".platform-links a");
  function syncSection() {
    const hash = location.hash;
    const windows = hash === "#windows";
    if (windows || hash === "#install" || !document.querySelector(".platform-links [aria-current]")) {
      document.querySelector(".windows").hidden = !windows;
      document.querySelector(".mac").hidden = windows;
      guideLinks.forEach((link) => {
        if (link.hash === (windows ? "#windows" : "#install")) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      });
    }
    document.querySelectorAll(".lang-menu a").forEach((a) => {
      a.hash = document.getElementById(hash.slice(1)) ? hash : "";
    });
  }
  syncSection();
  window.addEventListener("hashchange", syncSection);

  // GitHub star count: shown only once there is at least one star; cached per browser session.
  const gh = document.querySelector(".gh[data-repo]");
  if (gh) {
    const key = `stars:${gh.dataset.repo}`;
    const showStars = (n) => {
      if (typeof n !== "number" || n < 1) return;
      const stars = gh.querySelector(".stars");
      stars.querySelector("b").textContent = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
      stars.hidden = false;
    };
    let cached = null;
    try { cached = sessionStorage.getItem(key); } catch (e) {}
    if (cached !== null) showStars(Number(cached));
    else {
      fetch(`https://api.github.com/repos/${gh.dataset.repo}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((repo) => {
          try { sessionStorage.setItem(key, String(repo.stargazers_count)); } catch (e) {}
          showStars(repo.stargazers_count);
        })
        .catch(() => {});
    }
  }

  // ---------- Time of day: match the hero to the visitor's clock, like the app does ----------
  const copy = {
    "zh-Hant": {
      periods: { day: "白天", dusk: "黃昏", night: "夜晚" },
      clock: (period) => `現在是${period}`,
      room: (period) => `${period}的房間`,
      play: "播放一天",
      pause: "暫停",
    },
    en: {
      periods: { day: "daytime", dusk: "dusk", night: "night" },
      clock: (period) => `It’s ${period} where you are`,
      room: (period) => `${period[0].toUpperCase()}${period.slice(1)} in her room`,
      play: "Play a day",
      pause: "Pause",
    },
    ja: {
      periods: { day: "日中", dusk: "夕暮れ", night: "夜" },
      clock: (period) => `今は${period}です`,
      room: (period) => `${period}の部屋`,
      play: "1日を再生",
      pause: "一時停止",
    },
    ko: {
      periods: { day: "낮", dusk: "해 질 녘", night: "밤" },
      clock: (period) => `지금은 ${period}이에요`,
      room: (period) => `${period}의 방`,
      play: "하루 재생",
      pause: "일시 정지",
    },
  }[language];
  const clock = document.getElementById("clock");
  const buttons = document.querySelectorAll(".dial button");
  const periodFor = (h) => (h >= 6 && h < 17 ? "day" : h >= 17 && h < 19 ? "dusk" : "night");

  function show(period, fromClock) {
    document.body.dataset.time = period;
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.set === period)));
    const icon = document.querySelector(`.dial [data-set="${period}"] svg`);
    clock.replaceChildren(icon.cloneNode(true), document.createTextNode(fromClock ? copy.clock(copy.periods[period]) : copy.room(copy.periods[period])));
  }

  show(periodFor(new Date().getHours()), true);
  buttons.forEach((b) => b.addEventListener("click", () => show(b.dataset.set, false)));

  const miku = document.getElementById("miku-wrap");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const hero = document.querySelector(".hero");
  hero.addEventListener("pointermove", (event) => {
    if (reduceMotion.matches || event.pointerType !== "mouse") return;
    const rect = hero.getBoundingClientRect();
    hero.style.setProperty("--x", ((event.clientX - rect.left) / rect.width - 0.5).toFixed(3));
    hero.style.setProperty("--y", ((event.clientY - rect.top) / rect.height - 0.5).toFixed(3));
  });
  hero.addEventListener("pointerleave", () => {
    hero.style.removeProperty("--x");
    hero.style.removeProperty("--y");
  });

  miku.addEventListener("click", () => {
    if (reduceMotion.matches) return;
    miku.classList.remove("poked");
    void miku.offsetWidth;
    miku.classList.add("poked");
  });
  miku.addEventListener("animationend", (event) => {
    if (event.animationName === "poke") miku.classList.remove("poked");
  });

  const clip = document.querySelector(".clip video");
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) clip.pause();
  }).observe(clip);

  // ---------- Live background demo (the app's ambience engine in an iframe) ----------
  const frame = document.getElementById("live-demo");
  if (frame) {
    const slider = document.getElementById("live-hour");
    const out = document.getElementById("live-clock");
    const play = document.getElementById("live-play");
    const send = (m) => frame.contentWindow && frame.contentWindow.postMessage({ type: "miku-demo-set", ...m }, window.location.origin);
    function setHourUI(hour) {
      const minutes = Math.min(1439, Math.round(hour * 60));
      const time = [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
      slider.value = String(hour);
      slider.setAttribute("aria-valuetext", time);
      out.textContent = time;
    }
    const now = new Date();
    let hour = now.getHours() + now.getMinutes() / 60;
    let demoPaused = true;
    setHourUI(hour);

    const setPlaying = (on) => { play.setAttribute("aria-pressed", String(on)); play.textContent = on ? copy.pause : copy.play; send({ playing: on }); };

    document.querySelectorAll(".live .chips").forEach((group) => {
      group.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        group.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        send({ [group.dataset.key]: b.dataset.value });
      });
    });
    slider.addEventListener("input", () => { hour = Number(slider.value); setHourUI(hour); setPlaying(false); send({ hour }); });
    play.addEventListener("click", () => setPlaying(play.getAttribute("aria-pressed") !== "true"));

    window.addEventListener("message", (e) => {
      if (e.source !== frame.contentWindow || e.origin !== window.location.origin || !e.data) return;
      if (e.data.type === "miku-demo-ready") {
        const pressed = (key) => document.querySelector(`.live .chips[data-key="${key}"] [aria-pressed="true"]`).dataset.value;
        send({ scene: pressed("scene"), weather: pressed("weather"), hour, playing: play.getAttribute("aria-pressed") === "true", paused: demoPaused });
      } else if (e.data.type === "miku-demo" && play.getAttribute("aria-pressed") === "true") {
        hour = e.data.hour;
        setHourUI(hour);
      }
    });
    // Only animate while the demo is on screen.
    new IntersectionObserver(([en]) => {
      demoPaused = !en.isIntersecting;
      send({ paused: demoPaused });
    }).observe(frame);
  }
})();
