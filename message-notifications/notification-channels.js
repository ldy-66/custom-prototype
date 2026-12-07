(() => {
  const dockPreview = new URLSearchParams(location.search).get("preview") === "notice-strip";
  const key = side => "oms.notice.settings." + side;
  const load = side => {
    try { return JSON.parse(localStorage.getItem(key(side))); }
    catch { return null; }
  };
  const save = (side, payload) => localStorage.setItem(key(side), JSON.stringify(payload));
  const dialogEvents = {
    Trader: ["手工单成交价格校验","HT订单确认","手工单确认撤单","HT改单确认","单笔成交","未完全委托","待审批订单","子单拒单","撤单失败","触发风控线"],
    Custom: ["单笔成交","未完全委托","撤单失败"],
  };

  const orderGroups = {
    Custom: [["委托结果", [
      ["撤单失败", "order.cancelFailure"],
      ["委托确认失败", "order.confirmFailure"],
      ["未完全委托", "order.partial"],
      ["委托撤单", "order.cancel"],
      ["委托执行拒单", "order.childReject"],
      ["单笔成交", "order.execution"],
    ]]],
    Trader: [
      ["母单", [
        ["HT下单待确认", "order.htPending"],
        ["HT改单待确认", "order.htAmend"],
      ]],
      ["子单", [["手工单撤单待确认", "order.htCancel"]]],
      ["订单结果", [
        ["撤单失败", "order.cancelFailure"],
        ["HT确认失败", "order.confirmFailure"],
        ["未完全委托", "order.partial"],
      ]],
      ["审批", [["待审批订单", "order.approval"]]],
    ],
  };
  const sharedMessageCatalog = [
    ["风控", [
      ["触发风控线", [["触发风控线", "risk.existing"]]],
      ["强制撤单", [["强制撤单", "risk.forcedCancel"]]],
    ]],
    ["融券", [
      ["召回", [["召回", "lending.recall"]]],
      ["超额敞口", [["超额敞口", "risk.exposure"]]],
      ["锁券及还券失败", [["锁券及还券失败", "lending.failure", "Custom"]]],
    ]],
  ];

  function lendingEnabled(side) {
    const override = new URLSearchParams(location.search).get("lending");
    if (override === "on") return true;
    if (override === "off") return false;
    return side === "Trader";
  }

  function messageGroups(side, includeLending = lendingEnabled(side)) {
    const availableGroups = [["订单", orderGroups[side]], ...sharedMessageCatalog];
    const catalog = includeLending ? availableGroups : availableGroups.filter(([category]) => category !== "融券");
    return catalog.map(([category, groups]) => ({
      label: category,
      groups: groups.map(([group, entries]) => ({
        label: group,
        types: entries.filter(([, , onlySide]) => !onlySide || onlySide === side)
          .map(([label, key]) => ({label, key, category, group})),
      })).filter(group => group.types.length),
    }));
  }

  function messageTypes(side, includeLending) {
    return messageGroups(side, includeLending).flatMap(category => category.groups.flatMap(group => group.types));
  }

  const popupGroups = {
    Trader: [["母单",["HT订单确认","HT改单确认"]],["子单",["手工单确认撤单"]],
      ["订单结果",["未完全委托","撤单失败"]],["手工成交校验",["手工单成交价格校验"]],
      ["审批",["待审批订单"]],["风控",["触发风控线"]]],
    Custom: [["委托结果",["单笔成交","未完全委托","撤单失败"]]],
  };

  const soundDefaults = { orderSuccess: "默认提示音", orderExecution: "清脆提示音" };
  const eventSetting = (channel, path) => path.split(".").reduce((value, field) => value?.[field], channel);

  function withMessageDefaults(settings, side) {
    const channel = settings.notification;
    const notification = {enabled: channel?.enabled !== false};
    for (const {key} of messageTypes(side, true)) {
      const [group, event] = key.split(".");
      notification[group] ??= {};
      notification[group][event] = eventSetting(channel, key) !== false;
    }
    return {...settings, notification};
  }

  function connect(side, workspace) {
    const supported = new Set(messageTypes(side).map(type => type.key));
    let current = load(side);
    applyPopupSettings(current?.settings?.dialogs);
    let frame;
    const settings = () => current?.settings;
    window.addEventListener("message", event => {
      if (event.origin !== location.origin || event.source !== frame?.contentWindow || event.data?.type !== "notice-settings-save") return;
      try {
        const payload = event.data.payload;
        save(side, payload);
        current = payload;
        applyPopupSettings(payload.settings?.dialogs);
        window.dispatchEvent(new Event("notice-settings-changed"));
        event.source.postMessage({type: "notice-settings-result", ok: true}, location.origin);
      } catch {
        event.source.postMessage({type: "notice-settings-result", ok: false}, location.origin);
      }
    });

    function open() {
      if (!frame || !frame.isConnected) {
        frame = document.createElement("iframe");
        frame.title = "系统设置";
        const lending = lendingEnabled(side) ? "on" : "off";
        frame.src = "prototypes/system-settings-notifications.html?embedded&v=5&lending=" + lending;
        frame.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff;z-index:9";
        frame.addEventListener("load", () => {
          frame.contentWindow.postMessage({type: "notice-settings-load", payload: current}, location.origin);
        });
        workspace.append(frame);
      }
      frame.hidden = false;
    }

    function allowsMessage(path) {
      const channel = settings()?.notification;
      return supported.has(path) && channel?.enabled !== false && eventSetting(channel, path) !== false;
    }

    function allowsDialog(dialog) {
      const dialogChannel = settings()?.dialogs;
      const index = dialogEvents[side].indexOf(dialog);
      if (side === "Trader" && ["手工单成交价格校验","待审批订单","单笔成交","子单拒单"].includes(dialog)) return false;
      return index >= 0 && (dialogChannel
        ? dialogChannel.enabled && dialogChannel.items["event" + index]
        : index < 2 || dialog === "触发风控线");
    }

    function dispatch({message, dialog, sound, addMessage, showDialog}) {
      if (message && allowsMessage(message)) addMessage?.();
      if (dialog && allowsDialog(dialog)) showDialog();
      const soundChannel = settings()?.sounds;
      const item = soundChannel?.items[sound];
      const name = soundChannel ? (soundChannel.enabled && item?.enabled && item.file) : soundDefaults[sound];
      if (name) play(name, current?.files);
    }

    return { open, close: () => { if (frame) frame.hidden = true; }, dispatch, allowsMessage, allowsDialog, side, settings };
  }

  function play(name, files = []) {
    const custom = files.find(file => file.name === name);
    if (custom) {
      new Audio(custom.url).play().catch(() => {});
      return;
    }
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      const context = new Context();
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.frequency.value = {"默认提示音":550,"清脆提示音":660,"柔和提示音":440,"强提醒音":880}[name] || 550;
      volume.gain.value = .08;
      tone.connect(volume).connect(context.destination);
      tone.onended = () => context.close();
      tone.start();
      tone.stop(context.currentTime + .22);
    } catch {}
  }

  const popupExamples = {
    1: {dialog:"撤单失败", level:"Error"},
    3: {dialog:"未完全委托", level:"Warning"},
    9: {dialog:"HT订单确认", level:"Info"},
    10: {dialog:"HT改单确认", level:"Info"},
    11: {dialog:"手工单确认撤单", level:"Info"},
    22: {dialog:"触发风控线", level:"Warning"},
    24: {dialog:"子单拒单", level:"Error"},
    25: {dialog:"单笔成交", level:"Info", sound:"orderExecution"},
  };

  function bindSamples(channels, rows, refresh, actionForMessage) {
    if (dockPreview) mountNoticeDock(channels, rows, refresh, actionForMessage);
    if (new URLSearchParams(location.search).get("preview") === "popups") {
      const ids = channels.side === "Custom" ? [1, 3, 25, 1] : [1, 9, 22, 3];
      ids.forEach((id, index) => {
        const item = rows.find(row => row.id === id);
        if (!item) return;
        const example = index === 3 && id === 1
          ? {...item, order: "DEMO-CANCEL-02", rejectReason: "委托已成交，当前没有可撤数量。"}
          : item;
        showPopup(example, {level: popupExamples[id].level, action: actionForMessage?.(example), autoDismiss: false});
      });
    }
    const examples = new Map(rows.flatMap(item => [[item.title, item], [item.sourceTitle ?? item.title, item]]));
    window.addEventListener("message", event => {
      if (event.origin !== location.origin || window.parent === window || event.source !== window.parent || event.data?.type !== "oms-notice-sample") return;
      const original = examples.get(event.data.title);
      if (!original) return;
      const item = {...original, id:nextMessageId(), unread:true,
        date:new Date().toLocaleDateString("sv-SE"),
        time:new Date().toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})};
      channels.dispatch({...popupExamples[original.id], message:item.noticeKey,
        addMessage: () => rows.unshift(item),
        showDialog: () => showPopup(item, {level: popupExamples[original.id]?.level, action: actionForMessage?.(item)}),
      });
      refresh();
    });
  }


  function mountNoticeDock(channels, rows, refresh, actionForMessage) {
    const shell = document.querySelector(".app-shell, .desktop-shell");
    const dock = document.createElement("section");
    dock.className = "business-notice-dock";
    dock.setAttribute("aria-label", "业务提醒");
    const idle = document.createElement("div");
    idle.className = "notice-dock-idle";
    const emptyText = document.createElement("span");
    emptyText.textContent = "暂无业务提醒";
    idle.append(emptyText);
    const pending = document.getElementById("pendingTaskReminder");
    if (pending) idle.append(pending);

    const content = document.createElement("div");
    content.className = "notice-dock-content";
    content.append(idle, mountPopups());

    const play = document.createElement("button");
    play.type = "button";
    play.className = "notice-dock-play";
    const ids = channels.side === "Trader" ? [1, 9, 22, 26, 30, 3] : [1, 25, 26, 3, 24, 27];
    const samples = ids.map(id => rows.find(item => item.id === id)).filter(Boolean);
    const levels = {24: "Error", 26: "Warning", 27: "Warning", 30: "Warning"};
    let nextSample = 0;
    let playbackTimer;

    function stop() {
      clearTimeout(playbackTimer);
      playbackTimer = undefined;
      play.textContent = "自动播放";
    }

    function sendSample() {
      const sample = samples[nextSample++];
      const now = new Date();
      const level = levels[sample.id] ?? popupExamples[sample.id]?.level;
      const item = {
        ...sample,
        id: nextMessageId(),
        unread: true,
        level: level.toLowerCase(),
        date: now.toLocaleDateString("sv-SE"),
        time: now.toLocaleTimeString("zh-CN", {hour:"2-digit", minute:"2-digit"}),
      };
      if (channels.allowsMessage(item.noticeKey)) {
        rows.unshift(item);
        refresh();
      }
      showPopup(item, {level, action: actionForMessage?.(item)});
      if (nextSample < samples.length) playbackTimer = setTimeout(sendSample, 420);
      else stop();
    }

    stop();
    play.addEventListener("click", () => {
      if (playbackTimer !== undefined) {
        stop();
        return;
      }
      nextSample = 0;
      play.textContent = "停止播放";
      sendSample();
    });
    function updatePlaybackState() {
      if (!popupsEnabled) stop();
      play.disabled = !popupsEnabled || !samples.length;
      play.title = popupsEnabled ? "连续播放示例提醒" : "请先在系统设置开启弹框总开关";
    }
    updatePlaybackState();
    window.addEventListener("notice-settings-changed", updatePlaybackState);
    const controls = document.createElement("div");
    controls.className = "notice-dock-controls";
    controls.append(play, popupCounter);
    dock.append(controls, content);
    shell.classList.add("has-notice-dock");
    shell.append(dock);

    function updateCapacity() {
      const style = getComputedStyle(dock);
      const width = parseFloat(style.getPropertyValue("--notice-card-width"));
      const gap = parseFloat(style.getPropertyValue("--notice-card-gap"));
      dockCapacity = Math.max(1, Math.floor((content.clientWidth + gap) / (width + gap)));
      applyPopupSettings(channels.settings()?.dialogs);
    }
    updateCapacity();
    new ResizeObserver(updateCapacity).observe(content);
  }

  let lastMessageId = 0;
  function nextMessageId() {
    lastMessageId = Math.max(Date.now(), lastMessageId + 1);
    return lastMessageId;
  }

  const defaultPopupLimit = 3;
  const popupLifetime = 5000;
  const popupQueue = [];
  const visiblePopups = [];
  const popupThemes = {
    Error: ["error", "!"],
    Warning: ["warning", "!"],
    Info: ["info", "i"],
  };
  let dockCapacity = Infinity;
  let popupLimit = defaultPopupLimit;
  let popupsEnabled = true;
  let popupCards, popupCounter;

  function popupDisplayLimit(dialogs) {
    const count = dialogs?.MaxNotificationCount;
    return Number.isSafeInteger(count) && count > 0 ? count : defaultPopupLimit;
  }

  function removePopup(entry) {
    entry.pauseTimer();
    entry.card.remove();
  }

  function applyPopupSettings(dialogs) {
    popupLimit = Math.min(popupDisplayLimit(dialogs), dockCapacity);
    popupsEnabled = dialogs?.enabled !== false;
    if (!popupCards) return;
    if (popupsEnabled) {
      const excess = visiblePopups.splice(popupLimit);
      excess.forEach(removePopup);
      popupQueue.unshift(...excess);
    } else {
      visiblePopups.splice(0).forEach(removePopup);
      popupQueue.length = 0;
    }
    showWaitingPopups();
  }

  function showWaitingPopups() {
    while (visiblePopups.length < popupLimit && popupQueue.length) {
      const next = popupQueue.shift();
      visiblePopups.push(next);
      popupCards.append(next.card);
      next.startTimer();
    }
    popupCounter.hidden = popupQueue.length === 0;
    popupCounter.textContent = popupQueue.length ? `还有 ${popupQueue.length} 条提醒` : "";
  }

  function mountPopups() {
    const stack = document.createElement("div");
    stack.className = "business-notice-stack";
    popupCards = document.createElement("div");
    popupCards.className = "business-notice-cards";
    popupCounter = document.createElement("div");
    popupCounter.className = "business-notice-counter";
    popupCounter.setAttribute("role", "status");
    stack.append(popupCards, popupCounter);
    return stack;
  }

  function showPopup(item, {level, action, autoDismiss = true} = {}) {
    if (!popupsEnabled || !Object.hasOwn(popupThemes, level)) return;
    if (!popupCards) document.querySelector(".notice-corner").append(mountPopups());

    const [tone, symbol] = popupThemes[level];
    const card = document.createElement("aside");
    card.className = "business-notice-popup";
    card.dataset.tone = tone;
    card.setAttribute("role", tone === "error" ? "alert" : "status");
    const icon = document.createElement("span");
    icon.className = "business-notice-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = symbol;
    const copy = document.createElement("div");
    copy.className = "business-notice-copy";
    const heading = document.createElement("strong");
    heading.textContent = item.title;
    const detail = document.createElement("div");
    detail.className = "business-notice-details";
    if (item.order) {
      const order = document.createElement("div");
      order.textContent = `委托编号：${item.order}`;
      detail.append(order);
    }
    const message = document.createElement("div");
    message.textContent = item.rejectReason ? `拒绝原因：${item.rejectReason}` : item.summary;
    detail.append(message);
    if (dockPreview && item.category) {
      const category = document.createElement("span");
      category.className = "business-notice-category";
      category.textContent = item.category;
      copy.append(category);
      message.title = message.textContent;
    }
    copy.append(heading, detail);

    let timer;
    let startedAt;
    let remaining = popupLifetime;
    const entry = {card, startTimer, pauseTimer};
    function pauseTimer() {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      remaining = Math.max(0, remaining - (performance.now() - startedAt));
    }
    function dismiss() {
      const index = visiblePopups.indexOf(entry);
      if (index === -1) return;
      visiblePopups.splice(index, 1);
      removePopup(entry);
      showWaitingPopups();
    }
    function startTimer() {
      if (!autoDismiss || timer !== undefined || !card.isConnected || card.matches(":hover, :focus-within")) return;
      startedAt = performance.now();
      timer = setTimeout(dismiss, remaining);
    }
    card.addEventListener("pointerenter", pauseTimer);
    card.addEventListener("pointerleave", startTimer);
    card.addEventListener("focusin", pauseTimer);
    card.addEventListener("focusout", () => queueMicrotask(startTimer));

    if (action) {
      const link = document.createElement("a");
      link.className = "business-notice-link";
      link.href = action.href;
      link.textContent = action.label;
      link.addEventListener("click", event => {
        event.preventDefault();
        dismiss();
        action.onClick();
      });
      copy.append(link);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "business-notice-close";
    close.setAttribute("aria-label", "关闭提醒");
    close.textContent = "×";
    close.addEventListener("click", dismiss);
    card.append(icon, copy, close);

    popupQueue.push(entry);
    showWaitingPopups();
  }

  window.NoticeChannels = {connect, load, save, bindSamples, showPopup, withMessageDefaults, messageGroups, messageTypes, nextMessageId, popupGroups, dialogEvents, popupDisplayLimit};
})();
