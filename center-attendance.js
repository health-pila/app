/* 센터 출석은 저장된 내 기록만 조회합니다. CRM 조회는 관리자 버튼에서만 실행합니다. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const monthCache = new Map();
  const CACHE_MS = 60000;
  const FIRST_DAY = "2026-09-01";
  const uuid = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const validDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + "T12:00:00Z")) && new Date(value + "T12:00:00Z").toISOString().slice(0, 10) === value;
  const koreanDate = value => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
    return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
  };
  const timeFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const stampFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const text = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
  let client = null, userId = "", role = "", sessionEpoch = 0;
  let monthRequest = 0, monthAbort = null, loadingMonth = "", monthError = "";
  let view = { key: "", selected: "" };
  let adminRequest = 0, selectedMember = "", adminContext = null, candidate = null, adminBusy = false;
  let transferPreview = null;
  let authSubscription = null;

  let homeTimer = 0;
  const monthOf = day => day.slice(0, 7) + "-01";
  function activeMonth() {
    if (role !== "member" || !userId || !client || $("appScreen")?.hidden !== false ||
        backgrounded || document.visibilityState === "hidden") return "";
    // 오늘 안내가 필요할 때만 다른 탭이나 지난달 달력에서도 이번 달을 먼저 확인합니다.
    if (noticeCheck || $("routineTabPanel")?.hidden === false) return monthOf(todayInSeoul());
    return $("workoutLogTabPanel")?.hidden === false ? view.key : "";
  }
  // 동기화 중이거나 자동 수집이 멈춰 있어도 달력에서 확인된 출석일은 유효합니다.
  function calendarDays(data) {
    return data?.month_state === "ready" || data?.month_state === "syncing" ? data.attendance_days : 0;
  }
  const welcome = $("attendanceWelcome");
  let noticeCheck = false, retryNotice = false, queuedNotice = null;
  let backgrounded = document.visibilityState === "hidden";
  const todayInSeoul = () => koreanDate(Date.now());

  // 회원별로 마지막 표시 날짜만 저장합니다. 출석 여부나 횟수는 저장하지 않습니다.
  // 연결 중과 출석 응원은 같은 하루 한 번 제한을 쓰고, 로그인 안내는 별도로 계산합니다.
  const noticeKey = () => "center-attendance-welcome:" + (role === "guest" ? "guest" : userId);
  const shownDays = new Map();
  function alreadyShown(day) {
    const key = noticeKey();
    if (shownDays.get(key) === day) return true;
    try { if (localStorage.getItem(key) === day) return true; } catch {}
    try { return sessionStorage.getItem(key) === day; } catch { return false; }
  }
  function rememberDay(day) {
    const key = noticeKey();
    shownDays.set(key, day);
    try { localStorage.setItem(key, day); return; } catch {}
    try { sessionStorage.setItem(key, day); } catch {}
  }

  function resetNotice() {
    noticeCheck = retryNotice = false;
    queuedNotice = null;
    if (welcome.open) welcome.close();
    text($("attendanceWelcomeTitle"), "");
    text($("attendanceWelcomeNote"), "");
    text($("attendanceWelcomeBadge"), "");
  }
  function signedOut(launch) {
    resetNotice();
    role = "guest";
    if (launch) checkLoginNotice();
    else shownDays.set(noticeKey(), todayInSeoul());
  }
  function checkLoginNotice() {
    const day = todayInSeoul();
    if (role !== "guest" || $("loginScreen").hidden || alreadyShown(day)) return;
    queuedNotice = { day, kind: "login", badge: "회원 안내",
      title: "로그인 후\n이용할 수 있어요", note: "출석 기록 · 운동 루틴 확인 / 홀딩 신청" };
    presentNotice();
  }
  function memberNotice(data, day) {
    if (!data.is_linked || data.month_state === "not_linked") {
      return { day, kind: "waiting", badge: "센터 출석",
        title: "센터에서 출석 기록 기능을 연결하는 중입니다.",
        note: "10분 ~ 1시간 후 쯤 기록이 연동됩니다." };
    }
    if (!["syncing", "ready"].includes(data.month_state) ||
        data.entries.some(entry => entry.date > day)) return null;

    const days = calendarDays(data);
    const today = data.entries.some(entry => entry.date === day);
    let title;
    if (!days) title = "🔥 이번 달도\n함께 운동해요!";
    else if (!today) title = days === 1 ? "🔥 이번 달 첫 운동을\n기록했어요!" : `🔥 이번 달\n${days}일 운동했어요!`;
    else if (days === 1) title = "🔥 이번 달 첫 운동,\n반가워요!";
    else if (days === 2) title = "🔥 이번 달\n두 번째 운동이에요!";
    else title = `🔥 이번 달${days >= 8 ? " 벌써" : ""}\n${days}번째 운동이에요!`;

    return { day, kind: "member", badge: Number(day.slice(5, 7)) + "월 출석",
      title, note: "참고로, 저희 센터 회원님들의 평균 출석은 월 6회!" };
  }
  function acceptNoticeData(data) {
    const day = todayInSeoul();
    if (role !== "member" || data.month_start !== monthOf(day) || backgrounded ||
        (!noticeCheck && !retryNotice && !queuedNotice && !welcome.open)) return;
    noticeCheck = retryNotice = false;
    queuedNotice = memberNotice(data, day);
    if (queuedNotice) presentNotice();
  }
  function presentNotice() {
    // 두 창에서 동시에 실행하거나 다른 팝업 뒤에서 대기한 경우에도 열기 직전에 재확인합니다.
    const next = queuedNotice;
    if (!next) return;
    const show = () => { if (queuedNotice === next) showNotice(next); };
    if (!welcome.open && navigator.locks?.request) {
      void navigator.locks.request(noticeKey(), show).catch(show);
    } else show();
  }
  function showNotice(next) {
    if (backgrounded || document.visibilityState === "hidden" || next.day !== todayInSeoul()) return;
    if (next.kind === "login" ? role !== "guest" || $("loginScreen").hidden :
        role !== "member" || $("appScreen").hidden) return;
    if (!welcome.open && alreadyShown(next.day)) {
      queuedNotice = null;
      return;
    }
    if (document.querySelector("dialog[open]:not(#attendanceWelcome), #workoutCameraModal:not([hidden])")) return;
    if (!welcome.open && document.activeElement?.matches("input, textarea, [contenteditable=true]")) return;
    const title = $("attendanceWelcomeTitle");
    welcome.dataset.kind = next.kind;
    text($("attendanceWelcomeBadge"), next.badge);
    title.replaceChildren();
    const [first, second] = next.title.split("\n");
    title.append(first);
    if (second) {
      const prefix = second.match(/^(?:\d+번째|\d+일|두 번째)/)?.[0];
      title.append(document.createElement("br"));
      if (prefix) {
        const value = document.createElement("strong");
        value.textContent = prefix;
        title.append(value, second.slice(prefix.length));
      } else title.append(second);
    }
    text($("attendanceWelcomeNote"), next.note);
    if (!welcome.open) welcome.showModal();
    // 조회 성공만으로는 소진하지 않고 실제 표시된 날에만 기록합니다.
    if (welcome.open && !alreadyShown(next.day)) rememberDay(next.day);
    queuedNotice = null;
  }
  welcome.querySelectorAll("[data-welcome-close]").forEach(button => {
    button.addEventListener("click", () => welcome.close());
  });
  welcome.addEventListener("click", event => {
    if (event.target !== welcome) return;
    const r = welcome.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)
      welcome.close();
  });
  // 문의 작성·결제·카메라 같은 기존 작업을 덮지 않습니다.
  const presentAfterAction = () => { if (queuedNotice) setTimeout(presentNotice, 0); };
  document.addEventListener("close", presentAfterAction, true);
  document.addEventListener("focusout", presentAfterAction);
  new MutationObserver(presentAfterAction).observe($("workoutCameraModal"), { attributes: true, attributeFilter: ["hidden"] });

  function enterBackground() {
    backgrounded = true;
    clearTimeout(homeTimer);
    queuedNotice = null;
    if (loadingMonth) {
      monthRequest++; monthAbort?.abort(); monthAbort = null; loadingMonth = "";
    }
  }
  function returnToApp() {
    if (!backgrounded || document.visibilityState === "hidden") return;
    backgrounded = false;
    if (role === "guest") { checkLoginNotice(); return; }
    if (role !== "member") return;
    noticeCheck = welcome.open || !alreadyShown(todayInSeoul());
    expireMonths();
    syncActiveMonth();
    void window.CenterMemberships?.load();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") enterBackground();
    else returnToApp();
  });
  window.addEventListener("pagehide", enterBackground);
  window.addEventListener("pageshow", returnToApp);

  function scheduleMonthCheck() {
    clearTimeout(homeTimer);
    const now = Date.now(), today = koreanDate(now), key = monthOf(today);
    const data = monthCache.get(key)?.data;
    if ($("routineTabPanel")?.hidden !== false || activeMonth() !== key) return;
    // 오늘 입장이 아직 동기화되지 않았다면 화면이 열려 있을 때만 저장된 출석을 재확인합니다.
    const untilTomorrow = Date.parse(today + "T00:00:00+09:00") + 86400000 - now + 100;
    const waiting = data?.is_linked && data.collection_enabled &&
      (data.month_state === "syncing" || !data.entries.some(entry => entry.date === today));
    const delay = waiting || monthError ? Math.min(untilTomorrow, 120000) : untilTomorrow;
    homeTimer = setTimeout(() => { void loadMonth(); }, delay);
  }
  function adminCurrent(epoch, request, member) {
    return role === "admin" && userId && client && sessionEpoch === epoch && adminRequest === request &&
      selectedMember === member && $("adminMemberSelect")?.value === member && !$("adminScreen")?.hidden;
  }
  // 실시간 신호는 화면을 다시 읽는 계기일 뿐입니다. 출석은 본인 조회로만 확인합니다.
  let attendanceRoom = null, refreshTimer = 0, signalRevision = 0;
  function stopAttendanceSignals() {
    clearTimeout(refreshTimer);
    const old = attendanceRoom, connection = client;
    attendanceRoom = null;
    if (old) {
      try { void Promise.resolve(connection?.removeChannel?.(old)).catch(() => {}); } catch {}
    }
  }
  function expireMonths() {
    signalRevision++;
    for (const entry of monthCache.values()) entry.at = 0;
  }
  function startAttendanceSignals() {
    if (role !== "member" || !uuid(userId) || typeof client?.channel !== "function") return;
    const epoch = sessionEpoch, owner = userId;
    try {
      const room = client.channel("att443:" + owner, { config: { private: true } });
      attendanceRoom = room;
      const current = () => sessionEpoch === epoch && owner === userId && room === attendanceRoom && role === "member";
      function refresh() {
        if (!current()) return;
        expireMonths();
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          if (current() && activeMonth()) void loadMonth();
        }, 180);
      }
      room.on("broadcast", { event: "refresh" }, refresh).subscribe(status => {
        // 로그인 조회와 채널 연결 사이에 들어온 출석도 놓치지 않습니다.
        if (status === "SUBSCRIBED") refresh();
      });
    } catch { stopAttendanceSignals(); }
  }
  function reset() {
    resetNotice();
    stopAttendanceSignals();
    window.CenterMemberships?.reset();
    sessionEpoch++; monthRequest++; adminRequest++;
    monthAbort?.abort(); monthAbort = null; loadingMonth = ""; monthError = "";
    client = null; userId = ""; role = ""; monthCache.clear(); view = { key: "", selected: "" };
    selectedMember = ""; adminContext = null; candidate = null; adminBusy = false;
    clearTransfer();
    if ($("adminLinkTransfer")) $("adminLinkTransfer").hidden = true;
    authSubscription?.unsubscribe(); authSubscription = null;
    if ($("adminAttendancePanel")) $("adminAttendancePanel").hidden = true;
    if ($("centerAttendanceDetails")) $("centerAttendanceDetails").hidden = true;
    $("centerAttendanceDetails")?.replaceChildren();
    text($("adminAttendanceCandidateName"), ""); text($("adminAttendanceStatus"), "");
    if ($("adminAttendanceCandidate")) $("adminAttendanceCandidate").hidden = true;
    text($("centerAttendanceCount"), "센터 출석"); text($("centerAttendanceStatus"), "");
    decorate(null); scheduleMonthCheck();
  }
  function start(connection, id, nextRole) {
    reset(); client = connection; userId = String(id || ""); role = nextRole;
    if (role === "member") window.CenterMemberships?.start(connection, userId);
    noticeCheck = role === "member" && !alreadyShown(todayInSeoul());
    startAttendanceSignals();
    if (client?.auth?.onAuthStateChange) {
      const result = client.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || (session?.user?.id && session.user.id !== userId)) reset();
      });
      authSubscription = result?.data?.subscription || null;
    }
  }
  function decorate(data) {
    const dates = new Set(data?.entries?.map(entry => entry.date) || []);
    document.querySelectorAll("#workoutCalendarDays [data-date]").forEach(button => {
      const day = button.dataset.date;
      const present = dates.has(day);
      button.classList.toggle("has-center-attendance", present);
      const [year, month, date] = day.split("-").map(Number);
      button.setAttribute("aria-label", `${year}년 ${month}월 ${date}일` +
        (button.dataset.closureReason ? ", " + button.dataset.closureReason : "") +
        (button.classList.contains("has-record") ? ", 운동 기록 있음" : "") + (present ? ", 센터 출석 있음" : ""));
    });
  }
  function validateMonth(data, key) {
    if (!data || data.month_start !== key || typeof data.is_linked !== "boolean" ||
        typeof data.collection_enabled !== "boolean" || !validDay(data.initial_from) ||
        !["before_start", "future", "not_linked", "syncing", "ready"].includes(data.month_state) ||
        !Number.isInteger(data.attendance_days) || data.attendance_days < 0 || data.attendance_days > 31 ||
        !Array.isArray(data.entries) || data.entries.length > 2000 || data.visit_count !== data.entries.length ||
        ![data.history_through, data.live_date].every(value => value === null || validDay(value)) ||
        !(data.last_synced_at === null || (typeof data.last_synced_at === "string" && Number.isFinite(Date.parse(data.last_synced_at))))) throw new Error("INVALID_MONTH");
    const entries = data.entries.map(entry => {
      if (!validDay(entry?.date) || entry.date.slice(0, 7) !== key.slice(0, 7) ||
          typeof entry.entered_at !== "string" || !Number.isFinite(Date.parse(entry.entered_at)) ||
          koreanDate(entry.entered_at) !== entry.date) throw new Error("INVALID_ENTRY");
      return { date: entry.date, entered_at: entry.entered_at };
    });
    if (new Set(entries.map(entry => entry.date)).size !== data.attendance_days) throw new Error("INVALID_COUNT");
    return { is_linked: data.is_linked, month_start: key, initial_from: data.initial_from,
      collection_enabled: data.collection_enabled, month_state: data.month_state,
      history_through: data.history_through, live_date: data.live_date, last_synced_at: data.last_synced_at,
      attendance_days: data.attendance_days, visit_count: data.visit_count, entries };
  }
  function renderMonth() {
    scheduleMonthCheck();
    const data = monthCache.get(view.key)?.data || null;
    decorate(data);
    const refreshing = loadingMonth === view.key;
    let message = "";
    let count = "센터 출석";
    if (!data) {
      if (view.key && view.key < FIRST_DAY) message = "센터 출석 기록은 2026년 9월 1일부터 표시됩니다.";
      else if (view.key > koreanDate(Date.now()).slice(0, 7) + "-01") message = "센터 출석은 이용 후 표시됩니다.";
      else if (monthError) message = "센터 출석을 불러오지 못했어요. 다시 확인해 주세요.";
      else if (refreshing) count = "센터 출석 확인 중";
    } else if (data.month_state === "not_linked") {
      count = "센터 출석 연결 전";
      message = "센터 출석은 앱 가입 후 1시간 정도 후에 표시됩니다.";
    } else if (data.month_state === "before_start") {
      message = "센터 출석 기록은 2026년 9월 1일부터 표시됩니다.";
    } else if (data.month_state === "future") {
      message = "센터 출석은 이용 후 표시됩니다.";
    } else {
      count = `이번달 출석 ${calendarDays(data)}일`;
      message = data.month_state === "syncing"
        ? ""
        : data.last_synced_at ? "최근 확인: " + stampFormat.format(new Date(data.last_synced_at)) : "날짜를 누르면 입장 시간을 볼 수 있어요.";
      if (monthError) message = "새로 불러오지 못해 이전에 확인한 출석을 표시하고 있어요.";
    }
    text($("centerAttendanceCount"), count);
    text($("centerAttendanceStatus"), message);
    const details = $("centerAttendanceDetails");
    if (!details) return;
    details.hidden = !view.selected;
    details.replaceChildren();
    if (!view.selected) return;
    const times = data?.entries.filter(entry => entry.date === view.selected) || [];
    if (!times.length) { details.hidden = true; return; }
    const heading = document.createElement("strong");
    const [, month, day] = view.selected.split("-").map(Number);
    heading.textContent = `${month}월 ${day}일 센터 입장`;
    details.append(heading);
    const body = document.createElement("span");
    body.textContent = times.map(entry => timeFormat.format(new Date(entry.entered_at))).join(" · ");
    details.append(body);
  }
  async function loadMonth(force = false) {
    const key = activeMonth();
    if (!key) return;
    if (key < FIRST_DAY || key > koreanDate(Date.now()).slice(0, 7) + "-01") { renderMonth(); return; }
    const cached = monthCache.get(key);
    if ((!force && !noticeCheck && cached && Date.now() - cached.at < CACHE_MS) || loadingMonth === key) { renderMonth(); return; }
    monthAbort?.abort();
    const controller = new AbortController(); monthAbort = controller;
    const request = ++monthRequest, epoch = sessionEpoch, owner = userId, revision = signalRevision;
    loadingMonth = key; monthError = ""; renderMonth();
    try {
      let query = client.rpc("broj_my_attendance", { p_month: key });
      if (typeof query.abortSignal === "function") query = query.abortSignal(controller.signal);
      const { data, error } = await query;
      if (epoch !== sessionEpoch || request !== monthRequest || owner !== userId) return;
      if (revision !== signalRevision) return;
      if (error) throw error;
      const prepared = validateMonth(data, key);
      monthCache.delete(key); monthCache.set(key, { data: prepared, at: Date.now() });
      while (monthCache.size > 12) monthCache.delete(monthCache.keys().next().value);
      acceptNoticeData(prepared);
    } catch {
      if (epoch !== sessionEpoch || request !== monthRequest || owner !== userId) return;
      // 조회 오류는 미연결이나 출석 0회로 간주하지 않습니다.
      // 다음 정상 응답에서 다시 판단하되 지난달 달력 조회를 막지 않습니다.
      if (noticeCheck) retryNotice = true;
      noticeCheck = false;
      monthError = "LOAD_FAILED";
    } finally {
      if (epoch === sessionEpoch && request === monthRequest) {
        loadingMonth = ""; monthAbort = null; renderMonth();
        const desired = activeMonth();
        if (desired && desired !== key) void loadMonth();
        else if (desired && revision !== signalRevision) void loadMonth(true);
      }
    }
  }
  function syncActiveMonth() {
    if (loadingMonth && loadingMonth !== activeMonth()) {
      monthRequest++; monthAbort?.abort(); monthAbort = null; loadingMonth = ""; monthError = "";
    }
    renderMonth();
    void loadMonth();
  }
  function onCalendar(year, monthIndex, selected) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) return;
    const key = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`;
    if (view.key !== key) monthError = "";
    view = { key, selected: validDay(selected) && selected.slice(0, 7) === key.slice(0, 7) ? selected : "" };
    syncActiveMonth(); void window.CenterMemberships?.load();
  }

  function showAdminMessage(message, state = "") {
    text($("adminAttendanceStatus"), message);
    if ($("adminAttendancePanel")) $("adminAttendancePanel").dataset.state = state;
  }
  function clearTransfer() {
    transferPreview = null;
    $("adminTransferSource").replaceChildren();
    text($("adminTransferTarget"), "");
    text($("adminTransferStatus"), "");
    $("adminTransferAccounts").hidden = true;
    $("adminTransferPreview").hidden = true;
    $("adminTransferOpen").setAttribute("aria-expanded", "false");
  }
  function transferAccountLabel(account) {
    const joined = Date.parse(account.joined_at);
    const date = Number.isFinite(joined) ? koreanDate(joined) : "확인 필요";
    return `${account.email || ("계정 " + account.id.slice(-8))} · 가입일 ${date}`;
  }
  function transferError(error) {
    if (error?.message === "TRANSFER_SYNC_BUSY" || ["55P03", "40P01", "57014"].includes(error?.code)) return "동기화 작업 중이에요. 잠시 후 다시 시도해 주세요.";
    if (error?.message === "TRANSFER_DATA_CONFLICT") return "기존 연결 정보가 달라요. 두 계정의 출석·이용권 정보를 확인해 주세요.";
    if (["TRANSFER_SELECTION_CHANGED", "TRANSFER_TARGET_LINKED", "TRANSFER_TARGET_UNAVAILABLE"].includes(error?.message)) return "계정 또는 연결 상태가 바뀌었어요. 회원을 다시 선택해 주세요.";
    return "연결 상태를 확인하지 못했어요. 두 계정의 상태를 다시 확인해 주세요.";
  }
  async function openTransfer() {
    if (role !== "admin" || adminBusy || !adminContext?.member.identity_ready || adminContext.link) return;
    if (!$("adminTransferPreview").hidden) { clearTransfer(); renderAdminContext(); return; }
    const member = selectedMember, epoch = sessionEpoch, request = ++adminRequest;
    adminBusy = true; candidate = null;
    $("adminTransferPreview").hidden = false;
    $("adminTransferOpen").setAttribute("aria-expanded", "true");
    text($("adminTransferStatus"), "같은 이름과 전화번호 끝자리로 연결된 계정을 찾고 있어요.");
    renderAdminContext();
    try {
      const { data, error } = await client.rpc("broj_admin_link_sources_v434", { p_target: member });
      if (!adminCurrent(epoch, request, member)) return;
      if (error) throw error;
      if (data?.target?.id !== member || !Array.isArray(data.sources) ||
          !data.sources.every(account => uuid(account?.id) && account.id !== member && account.crm)) throw Error("INVALID_ACCOUNTS");
      if (!data.sources.length) {
        text($("adminTransferStatus"), "같은 이름과 전화번호 끝자리로 연결된 기존 계정이 없어요.");
        return;
      }
      const select = $("adminTransferSource");
      if (data.sources.length > 1) select.add(new Option("기존 연결 계정을 선택해 주세요", ""));
      for (const account of data.sources) select.add(new Option(transferAccountLabel(account), account.id));
      transferPreview = data;
      text($("adminTransferStatus"), "");
      text($("adminTransferTarget"), transferAccountLabel(data.target));
      $("adminTransferAccounts").hidden = false;
    } catch (error) {
      if (adminCurrent(epoch, request, member)) text($("adminTransferStatus"), transferError(error));
    } finally {
      if (adminCurrent(epoch, request, member)) { adminBusy = false; renderAdminContext(); }
    }
  }
  async function applyTransfer() {
    const preview = transferPreview, member = selectedMember;
    const source = preview?.sources.find(item => item.id === $("adminTransferSource").value);
    if (role !== "admin" || adminBusy || !source || preview.target.id !== member || adminContext?.link) return;
    if (!window.confirm(`출석·이용권 연결을 옮길까요?\n\n기존 계정: ${transferAccountLabel(source)}\n받을 계정: ${transferAccountLabel(preview.target)}`)) return;
    const epoch = sessionEpoch, request = ++adminRequest;
    adminBusy = true; renderAdminContext(); text($("adminTransferStatus"), "출석·이용권 연결을 옮기고 있어요.");
    try {
      const { data, error } = await client.rpc("broj_admin_transfer_link_v434", {
        p_source: source.id, p_target: member, p_expected: { source, target: preview.target }
      });
      // The transfer can finish even if the administrator selects a different member.
      if (epoch !== sessionEpoch || role !== "admin") return;
      if (error) throw error;
      if (data?.ok !== true || data.source !== source.id || data.target !== member) throw Error("INVALID_RESULT");
      window.AdminMemberPicker?.setLink(source.id, false);
      window.AdminMemberPicker?.setLink(member, true);
      void window.AdminMemberAlerts?.refresh(true, true);
      if (!adminCurrent(epoch, request, member)) {
        if ([source.id, member].includes(selectedMember)) await selectAdminMember(selectedMember, true);
        return;
      }
      await selectAdminMember(member, true);
      if (epoch === sessionEpoch && selectedMember === member && adminContext?.link)
        showAdminMessage(`출석·이용권 연결을 가져왔어요. 이전한 출석 기록 ${data.attendance_count}건.`, "linked");
    } catch (error) {
      if (adminCurrent(epoch, request, member)) {
        const message = transferError(error);
        await selectAdminMember(member, true);
        if (epoch === sessionEpoch && selectedMember === member && !adminContext?.link) showAdminMessage(message);
      }
    } finally {
      if (adminCurrent(epoch, request, member)) { adminBusy = false; renderAdminContext(); }
    }
  }
  function renderAdminContext() {
    const panel = $("adminAttendancePanel"), button = $("adminAttendanceLookup");
    if (!panel || !button) return;
    panel.hidden = !selectedMember || role !== "admin";
    $("adminAttendanceCandidate").hidden = !candidate;
    $("adminAttendanceConfirm").disabled = adminBusy || !candidate;
    text($("adminAttendanceCandidateName"), candidate ? `${candidate.name} · 전화번호 끝 ${candidate.phone_last4}` : "");
    const member = adminContext?.member;
    const linked = Boolean(adminContext?.link);
    button.textContent = !member || linked ? "연결 상태 새로고침" : "브로제이 회원 조회";
    $("adminLinkTransfer").hidden = !member?.identity_ready || linked || panel.hidden;
    $("adminTransferOpen").disabled = adminBusy;
    $("adminTransferOpen").textContent = $("adminTransferPreview").hidden ? "출석·이용권 연결 가져오기" : "연결 이전 닫기";
    $("adminTransferSource").disabled = adminBusy;
    $("adminTransferApply").disabled = adminBusy || !transferPreview || !$("adminTransferSource").value;
    button.disabled = adminBusy || !selectedMember || (member && !linked && member.identity_ready !== true);
  }
  async function selectAdminMember(id, force = false) {
    const member = String(id || "");
    if (!force && member === selectedMember && adminContext) return;
    const request = ++adminRequest, epoch = sessionEpoch;
    clearTransfer();
    selectedMember = member; adminContext = null; candidate = null; adminBusy = false;
    renderAdminContext();
    if (!uuid(member) || role !== "admin" || !client || $("adminScreen")?.hidden) return;
    adminBusy = true; renderAdminContext(); showAdminMessage("센터 출석 연결 상태를 확인하고 있어요.");
    try {
      const { data, error } = await client.rpc("broj_admin_member_context", { p_user_id: member });
      if (!adminCurrent(epoch, request, member)) return;
      if (error || data?.member?.user_id !== member || typeof data.member.display_name !== "string" ||
          typeof data.member.identity_ready !== "boolean") throw new Error("INVALID_CONTEXT");
      if (data.link !== null && (typeof data.link?.crm_member_id !== "string" || !data.link.crm_member_id.trim())) throw new Error("INVALID_LINK");
      adminContext = data;
      window.AdminMemberPicker?.setLink(member, data.link !== null);
      if (data.link) {
        window.AdminMemberAlerts?.linked(member);
        const stamp = data.link.last_synced_at && Number.isFinite(Date.parse(data.link.last_synced_at))
          ? " 최근 출석 확인: " + stampFormat.format(new Date(data.link.last_synced_at)) : " 출석 기록 연결을 준비 중이에요.";
        showAdminMessage("센터 회원 연결 완료." + stamp, "linked");
      } else if (!data.member.identity_ready) showAdminMessage("앱 회원의 이름과 전화번호 끝 4자리를 먼저 확인해 주세요.");
      else showAdminMessage("회원 조회 후 이름과 전화번호 끝 4자리를 확인하고 연결해 주세요.");
    } catch {
      if (adminCurrent(epoch, request, member)) showAdminMessage("연결 상태를 확인하지 못했어요. 회원을 다시 선택해 주세요.");
    } finally {
      if (adminCurrent(epoch, request, member)) { adminBusy = false; renderAdminContext(); }
    }
  }
  async function lookup() {
    if (adminBusy || role !== "admin") return;
    const member = selectedMember;
    if (!adminContext) { await selectAdminMember(member, true); return; }
    if (adminContext.link) { await selectAdminMember(member, true); return; }
    if (!adminContext.member.identity_ready) return;
    const epoch = sessionEpoch, request = ++adminRequest;
    clearTransfer();
    const profile = { ...adminContext.member };
    candidate = null; adminBusy = true; renderAdminContext(); showAdminMessage("센터 회원을 조회하고 있어요.");
    try {
      const { data, error } = await client.functions.invoke("broj-member-lookup", { body: { user_id: member } });
      if (!adminCurrent(epoch, request, member)) return;
      let code = data?.code;
      if (error && error.context?.clone) { try { code = (await error.context.clone().json()).code; } catch {} }
      if (!adminCurrent(epoch, request, member)) return;
      if (code === "already_linked" && data?.ok) { adminBusy = false; await selectAdminMember(member, true); return; }
      if (error || data?.ok !== true) {
        showAdminMessage(code === "API_BUDGET_REACHED" ? "현재 조회가 많아요. 잠시 후 다시 확인해 주세요." : "센터 회원을 조회하지 못했어요. 잠시 후 다시 시도해 주세요.");
        return;
      }
      if (data.member?.user_id !== member || data.member.display_name !== profile.display_name ||
          data.member.phone_last4 !== profile.phone_last4) {
        showAdminMessage("회원 정보가 변경됐어요. 회원을 다시 선택해 주세요."); return;
      }
      if (data.code === "ambiguous") { showAdminMessage("같은 이름과 끝 번호의 센터 회원이 여러 명이에요. CRM에서 회원 정보를 먼저 확인해 주세요."); return; }
      if (data.code === "no_match") { showAdminMessage("일치하는 센터 회원을 찾지 못했어요. 앱과 CRM의 이름·끝 번호를 확인해 주세요."); return; }
      const found = data.candidates;
      if (data.code !== "match_found" || data.can_confirm !== true || data.search_complete !== true ||
          !Array.isArray(found) || found.length !== 1 || typeof found[0]?.crm_member_id !== "string" ||
          !found[0].crm_member_id.trim() || found[0].crm_member_id.length > 500 ||
          typeof found[0].name !== "string" || found[0].phone_last4 !== profile.phone_last4) throw new Error("INVALID_CANDIDATE");
      candidate = { crm_member_id: found[0].crm_member_id, name: found[0].name, phone_last4: found[0].phone_last4,
        expected_name: profile.display_name, expected_last4: profile.phone_last4 };
      showAdminMessage("아래 센터 회원이 선택한 앱 회원과 같은 분인지 확인해 주세요.");
    } catch {
      if (adminCurrent(epoch, request, member)) showAdminMessage("센터 회원을 조회하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      if (adminCurrent(epoch, request, member)) { adminBusy = false; renderAdminContext(); }
    }
  }
  async function confirmLink() {
    if (adminBusy || !candidate || !adminContext || role !== "admin" || adminContext.link) return;
    const member = selectedMember, preview = { ...candidate }, epoch = sessionEpoch, request = ++adminRequest;
    if (!adminCurrent(epoch, request, member)) return;
    adminBusy = true; renderAdminContext(); showAdminMessage("회원 연결을 저장하고 있어요.");
    try {
      const { data, error } = await client.rpc("broj_confirm_member_link", { p_user_id: member,
        p_crm_member_id: preview.crm_member_id, p_expected_name: preview.expected_name, p_expected_last4: preview.expected_last4 });
      if (!adminCurrent(epoch, request, member)) return;
      candidate = null;
      if (!error && data?.ok === true && ["linked", "already_linked"].includes(data.code)) {
        window.AdminMemberPicker?.setLink(member, true);
        window.AdminMemberAlerts?.linked(member);
        adminBusy = false;
        window.AdminWorkspace?.memberLinked(member);
        // The request workspace may have released this completed selection.
        // Do not restore its CRM context after the empty-selection handler ran.
        if (!adminCurrent(epoch, request, member)) return;
        await selectAdminMember(member, true); return;
      }
      if (data?.code === "profile_changed" || data?.code === "identity_not_ready") {
        adminContext = null; showAdminMessage("회원 정보가 바뀌었어요. 회원을 다시 선택해 주세요.");
      } else if (data?.code === "link_conflict") showAdminMessage("이미 다른 계정에 연결돼 있어요. 같은 회원이라면 ‘출석·이용권 연결 가져오기’에서 기존 계정을 확인해 주세요.");
      else showAdminMessage("연결을 확인하지 못했어요. 연결 상태를 다시 확인해 주세요.");
    } catch {
      if (adminCurrent(epoch, request, member)) { candidate = null; showAdminMessage("연결을 확인하지 못했어요. 회원을 다시 선택해 주세요."); }
    } finally {
      if (adminCurrent(epoch, request, member)) { adminBusy = false; renderAdminContext(); }
    }
  }

  $("adminTransferOpen")?.addEventListener("click", () => { void openTransfer(); });
  $("adminTransferSource")?.addEventListener("change", renderAdminContext);
  $("adminTransferApply")?.addEventListener("click", () => { void applyTransfer(); });
  $("adminAttendanceLookup")?.addEventListener("click", () => { void lookup(); });
  $("adminAttendanceConfirm")?.addEventListener("click", () => { void confirmLink(); });
  $("adminMemberSelect")?.addEventListener("attendance-status-change", () => {
    if (role !== "admin" || !adminContext || adminBusy || candidate || !selectedMember || $("adminScreen")?.hidden) return;
    const linked = window.AdminMemberPicker?.linkState(selectedMember);
    if (typeof linked === "boolean" && linked !== Boolean(adminContext.link)) void selectAdminMember(selectedMember, true);
  });
  window.CenterAttendance = Object.freeze({ reset, signedOut,
    startMember: (connection, id) => start(connection, id, "member"),
    startAdmin: (connection, id) => start(connection, id, "admin"),
    onCalendar, onTab: () => {
      syncActiveMonth(); void window.CenterMemberships?.load();
    }, selectAdminMember, isAdminBusy: () => role === "admin" && adminBusy });
})();
