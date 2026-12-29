// Onion Skin 1.0.0 (dev.drawingapps.onion-skin) — 图层窗口洋葱皮
// 作者: NorMimo
//
// 规格:
//   1. 打开开关时读取当前所在的图层, 将除目标图层之外的图层透明度降低;
//   2. 读取到图层切换操作时重复上述流程;
//   3. 流程结束后 20ms 内更新一次状态核对: 目标图层与被操作图层是否一致, 不一致则
//      更新状态重新走流程 (这也是事件被宿主忙碌吞掉时的自愈机制);
//   4. 目标是图层组时, 组内部图层全部 100%; 目标的祖先组链也保持 100%。
//
// UI (两层):
//   第一层   洋葱皮 (右侧开关) + 居中向下箭头
//   第二层   点箭头展开, 抽屉式延展于窗口下方: 非目标图层的不透明度滑块
//
// 锚定语义: 目标图层一律以 document.info.currentLayer (引擎槽, 与 layers.* 同空间)
//          为唯一权威源 —— 事件 detail 是 UI 列表下标 (含蒙版/折叠组内层时错位),
//          不采用; 主线程直查引擎 JNI 有竞态, 不采用。
// 快照语义: 开关开启时一次性记录全部图层的 uuid->原透明度; 切层流程只"按快照恢复"
//          再"按新目标淡化", 永不重建快照 (原值不会被淡化值污染); 关闭/退出时清空。
// 同步语义: layers.tree (UI 镜像) 与 layers.list (引擎) 在文档切换/结构变化后可能
//          不同步, 流程前逐层比对 index->name, 一致后才写入 (uuid/index 跨表不串)。
// 撤销语义: 透明度写入走 layers.setProps 批量 (整批单步撤销), 同值写入引擎幂等跳过。
// 蒙版:    nodeType 10..13 的蒙版节点不淡化 (蒙版 opacity 是遮罩强度)。

// ---------------------------------------------------------------- 基础工具

var DIM_DEFAULT = 0.15;   // 默认淡化到 15%
var HOLD_THRESHOLD_MS = 500;
var SET_PROPS_BATCH = 60; // layers.setProps 单次上限 64, 留余量
var VERIFY_SPIN_MS = 20;  // 规格: 流程结束后 20ms 内做一次状态核对
var VERIFY_MAX_PASS = 3;  // 核对不一致时重走流程的收敛上限

function invoke(method, args) {
    var res = JSON.parse(host.invoke(method, args || {}));
    if (!res.ok) throw new Error(res.error || method + " failed");
    return res.value;
}

function tryInvoke(method, args) {
    try {
        return invoke(method, args);
    } catch (e) {
        host.log("onion-skin:", method, "failed:", e && e.message ? e.message : e);
        return null;
    }
}

function clamp(v, lo, hi) {
    v = Number(v);
    if (!isFinite(v)) v = lo;
    return v < lo ? lo : (v > hi ? hi : v);
}

function nowMs() {
    return Date.now();
}

/** 同步短等待 (QuickJS 无 setTimeout), 仅用于流程尾部 20ms 核对窗口与镜像同步 */
function spinWait(ms) {
    var t0 = nowMs();
    while (nowMs() - t0 < ms) { /* spin */ }
}

// ---------------------------------------------------------------- 持久化状态

/** cfg = { enabled, dim(0..0.9), target(被操作图层/锚定槽位) } */
function readCfg() {
    var cfg = { enabled: false, dim: DIM_DEFAULT, target: -1 };
    var raw = tryInvoke("store.get", { key: "cfg" });
    if (raw && raw.value) {
        try {
            var o = JSON.parse(raw.value);
            if (o && typeof o === "object") {
                cfg.enabled = !!o.enabled;
                cfg.dim = clamp(o.dim == null ? DIM_DEFAULT : o.dim, 0, 0.9);
                cfg.target = (typeof o.target === "number" && isFinite(o.target)) ? o.target : -1;
            }
        } catch (e) { /* 脏数据按默认处理 */ }
    }
    return cfg;
}

function writeCfg(cfg) {
    tryInvoke("store.set", {
        key: "cfg",
        value: JSON.stringify({ enabled: !!cfg.enabled, dim: cfg.dim, target: cfg.target })
    });
}

/** 快照 = { uuid: 开启前的原透明度 }, 仅开启时建立一次 */
function readSnap() {
    var raw = tryInvoke("store.get", { key: "snap" });
    if (!raw || !raw.value) return {};
    try {
        var o = JSON.parse(raw.value);
        return (o && typeof o === "object") ? o : {};
    } catch (e) {
        return {};
    }
}

function writeSnap(snap) {
    return tryInvoke("store.set", { key: "snap", value: JSON.stringify(snap) }) != null;
}

function clearSnap() {
    tryInvoke("store.delete", { key: "snap" });
}

// ---------------------------------------------------------------- 图层读取

/** 当前所在图层 (引擎槽, 权威目标源), 失败 -1 */
function currentTarget() {
    var doc = tryInvoke("document.info", {});
    return doc && typeof doc.currentLayer === "number" ? doc.currentLayer : -1;
}

/** layers.tree 节点表 (index/uuid/parentIndex/childIndices/isGroup/nodeType) */
function treeNodes() {
    var t = tryInvoke("layers.tree", {});
    return (t && t.layers) ? t.layers : null;
}

function isMaskNode(node) {
    return !!node && node.nodeType >= 10 && node.nodeType <= 13;
}

/** tree(宿主镜像) 与 list(引擎真身) 是否已同步: 文档切换/结构变化后镜像会滞后 */
function treeListConsistent(nodes, list) {
    if (!nodes || !list || nodes.length !== list.length) return false;
    var byIndex = {};
    for (var i = 0; i < nodes.length; i++) byIndex[nodes[i].index] = nodes[i];
    for (var k = 0; k < list.length; k++) {
        var n = byIndex[list[k].index];
        if (!n || String(n.name) !== String(list[k].name)) return false;
    }
    return true;
}

/**
 * 等待镜像同步后读取 tree/list (上限 5x20ms):
 * 镜像滞后时 uuid(tree) 与 index(list) 跨表关联会全部错配 (淡化一层都不写),
 * 必须两者一致才动手。
 */
function readLayersSynced() {
    for (var i = 0; i < 5; i++) {
        var nodes = treeNodes();
        var list = tryInvoke("layers.list", {});
        if (treeListConsistent(nodes, list)) return { nodes: nodes, list: list, synced: true };
        spinWait(VERIFY_SPIN_MS);
    }
    return { nodes: treeNodes(), list: tryInvoke("layers.list", {}), synced: false };
}

/**
 * 保持 100% 的集合 (规格 4):
 * 目标本身 + 目标的祖先组链 + (目标是组时) 组内整棵子树。
 */
function skipSet(nodes, target) {
    var out = {};
    var byIndex = {};
    for (var i = 0; i < nodes.length; i++) byIndex[nodes[i].index] = nodes[i];
    out[target] = true;
    // 祖先组链 (组透明度会连带目标变淡, 必须保持 100%)
    var cur = byIndex[target];
    var guard = 0;
    while (cur && typeof cur.parentIndex === "number" && cur.parentIndex >= 0 && guard++ < 256) {
        out[cur.parentIndex] = true;
        cur = byIndex[cur.parentIndex];
    }
    // 目标是组: 组内部全部 100% (整棵子树)
    var node = byIndex[target];
    if (node && node.isGroup && node.childIndices && node.childIndices.length) {
        var stack = [];
        for (var c = 0; c < node.childIndices.length; c++) stack.push(node.childIndices[c]);
        var guard2 = 0;
        while (stack.length && guard2++ < 4096) {
            var idx = stack.pop();
            if (out[idx]) continue;
            out[idx] = true;
            var child = byIndex[idx];
            if (child && child.childIndices) {
                for (var k = 0; k < child.childIndices.length; k++) stack.push(child.childIndices[k]);
            }
        }
    }
    return out;
}

// ---------------------------------------------------------------- 核心流程

/** 把 {opacity: v, indices: [...]} 分组批量写 (每批单步撤销) */
function writeGroups(groups) {
    var written = 0;
    for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        for (var s = 0; s < g.indices.length; s += SET_PROPS_BATCH) {
            var r = tryInvoke("layers.setProps", {
                indices: g.indices.slice(s, s + SET_PROPS_BATCH),
                props: { opacity: g.opacity }
            });
            if (r) written += g.indices.length;
        }
    }
    return { ok: true, written: written };
}

/** 按快照全量恢复到开启前原透明度 (仅关闭/退出时用; 快照保持不动) */
function restoreFromSnap() {
    var snap = readSnap();
    var uuids = [];
    for (var u in snap) {
        if (Object.prototype.hasOwnProperty.call(snap, u)) uuids.push(u);
    }
    if (!uuids.length) return { ok: true, written: 0 };
    var data = readLayersSynced();
    var nodes = data.nodes;
    if (!nodes) return { ok: false, error: "layers.tree unavailable" };
    var byUuid = {};
    for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].uuid) byUuid[nodes[i].uuid] = nodes[i].index;
    }
    var groups = {};
    for (var j = 0; j < uuids.length; j++) {
        var idx = byUuid[uuids[j]];
        if (idx == null || idx <= 0) continue; // 已删除 / 背景层跳过
        var val = clamp(snap[uuids[j]], 0, 1);
        var key = val.toFixed(4);
        if (!groups[key]) groups[key] = { opacity: val, indices: [] };
        groups[key].indices.push(idx);
    }
    return writeGroups(groups);
}

/**
 * 一轮流程的增量同步 (规格 1 的"除目标图层之外"):
 * 目标态 = skip 集内恢复原值 / 集外淡化到 dim, 只写与当前值不同的图层。
 */
function syncTo(target) {
    var cfg = readCfg();
    var snap = readSnap();
    var data = readLayersSynced();
    var nodes = data.nodes;
    var list = data.list;
    if (!nodes || !list) return { ok: false, error: "layers unavailable" };
    var skip = skipSet(nodes, target);
    var byIndex = {};
    for (var i = 0; i < nodes.length; i++) byIndex[nodes[i].index] = nodes[i];
    var groups = {};
    var snapDirty = false;
    for (var k = 0; k < list.length; k++) {
        var layer = list[k];
        var node = byIndex[layer.index];
        if (layer.index <= 0) continue;                 // 背景层引擎强制不透明
        if (isMaskNode(node)) continue;                  // 蒙版是遮罩强度, 不淡化
        var uuid = node && node.uuid ? node.uuid : "";
        if (!uuid) continue;                             // 无标识的节点不动
        if (!(uuid in snap)) {
            // 开启后新建的图层: 记录当前透明度为原值并纳入管理
            snap[uuid] = layer.opacity;
            snapDirty = true;
        }
        var want = skip[layer.index] ? clamp(snap[uuid], 0, 1) : cfg.dim;
        if (Math.abs(Number(layer.opacity) - want) <= 0.005) continue; // 已到位不写
        var key = want.toFixed(4);
        if (!groups[key]) groups[key] = { opacity: want, indices: [] };
        groups[key].indices.push(layer.index);
    }
    if (snapDirty) writeSnap(snap);
    var r = writeGroups(groups);
    r.synced = data.synced;
    return r;
}

/**
 * 目标就绪等待: 引擎切层是异步排队的, 事件到达时可能尚未生效;
 * 连续两次读取一致才认定目标稳定 (上限 4x20ms), 消灭"先锚错再纠正"的中间态。
 */
function waitTargetStable() {
    var prev = currentTarget();
    for (var i = 0; i < 4; i++) {
        spinWait(VERIFY_SPIN_MS);
        var cur = currentTarget();
        if (cur >= 0 && cur === prev) return cur;
        prev = cur;
    }
    return prev;
}

/**
 * 切层事件路径的目标就绪等待: 引擎 setCurrentLayer 异步排队, 事件到达时
 * document.info.currentLayer 可能仍是旧值 (== 上次锚定的 cfg.target)。
 *   - 已不等于上次锚定值 → 引擎已切换, 直接采用;
 *   - 仍等于上次锚定值 → 等待它变化 (上限 20x20ms), 超时兜底用当前值。
 */
function waitNewTarget() {
    var cfg = readCfg();
    var cur = currentTarget();
    if (cur < 0) return -1;
    if (cur !== cfg.target) return cur;
    for (var i = 0; i < 20; i++) {
        spinWait(VERIFY_SPIN_MS);
        var now = currentTarget();
        if (now >= 0 && now !== cur) return now;
    }
    return cur;
}

/**
 * 规格 1+2+3 的"上述流程" + 20ms 状态核对:
 *   读当前图层 -> 淡化其余 -> 20ms 后核对目标/被操作一致, 不一致更新状态重走流程。
 * targetOverride: 事件路径已等待确认的新目标 (缺省则走稳定等待)。
 */
function applyOnion(pass, targetOverride) {
    pass = pass || 0;
    var target = (targetOverride != null && targetOverride >= 0) ? targetOverride : waitTargetStable();
    if (target < 0) return { ok: false, error: "no active document session" };
    var sync = syncTo(target);
    var cfg = readCfg();
    cfg.target = target;
    writeCfg(cfg);

    // 规格 3: 流程结束后 20ms 的状态核对
    spinWait(VERIFY_SPIN_MS);
    var live = currentTarget();
    if (live >= 0 && live !== target) {
        host.log("onion-skin: verify mismatch anchored=", target, " live=", live, "- updating");
        if (pass + 1 < VERIFY_MAX_PASS) return applyOnion(pass + 1, live);
    }
    return { ok: true, target: target, live: live, written: sync ? (sync.written || 0) : 0 };
}

/** 开关开启: 建立一次性快照后走流程 */
function enableOnion() {
    var cfg = readCfg();
    var data = readLayersSynced();
    var nodes = data.nodes;
    var list = data.list;
    if (!nodes || !list) return { ok: false, error: "layers unavailable" };
    var byIndex = {};
    for (var i = 0; i < nodes.length; i++) byIndex[nodes[i].index] = nodes[i];
    var snap = {};
    for (var k = 0; k < list.length; k++) {
        var layer = list[k];
        var node = byIndex[layer.index];
        if (layer.index <= 0 || isMaskNode(node)) continue;
        if (node && node.uuid) snap[node.uuid] = layer.opacity;
    }
    if (!writeSnap(snap)) return { ok: false, error: "snapshot save failed (too many layers?)" };
    cfg.enabled = true;
    writeCfg(cfg);
    return applyOnion(0);
}

/** 开关关闭 / 退出画布: 恢复原样 */
function disableOnion() {
    var cfg = readCfg();
    restoreFromSnap();
    clearSnap();
    cfg.enabled = false;
    cfg.target = -1;
    writeCfg(cfg);
    return { ok: true };
}

function toggleOnion(forceOn) {
    var cfg = readCfg();
    var want = (forceOn == null) ? !cfg.enabled : !!forceOn;
    if (want === cfg.enabled) {
        if (want) applyOnion(0); // 已开启: 重走一遍流程以锚定当前图层
        return cfg;
    }
    if (want) {
        var r = enableOnion();
        if (!r || !r.ok) {
            disableOnion();
            tryInvoke("ui.toast", { message: "洋葱皮开启失败: 图层过多或文档未就绪" });
        }
    } else {
        disableOnion();
    }
    return readCfg();
}

// ---------------------------------------------------------------- 入口: 快捷动作

/** 点按 (触屏/快捷键/笔键按下均经过): 切换开/关 */
function onionPress(params) {
    var cfg = toggleOnion();
    tryInvoke("ui.toast", { message: cfg.enabled ? "洋葱皮已开启" : "洋葱皮已关闭" });
    return { ok: true, enabled: cfg.enabled };
}

/** hold 松开 (仅快捷键/笔键): 长按展开第二层 (不透明度滑块) */
function onionRelease(params) {
    var heldMs = Number(params && params.heldMs) || 0;
    if (heldMs < HOLD_THRESHOLD_MS) return { ok: true, mode: "toggle" };
    tryInvoke("store.set", { key: "expand", value: "1" });
    tryInvoke("panel.open", { id: "onionPanel", anchor: "cursor" });
    return { ok: true, mode: "expand" };
}

// ---------------------------------------------------------------- 入口: 面板 (两层 UI)

/**
 * 第一层: 洋葱皮 (右侧开关) + 居中向下箭头
 * 第二层: 点箭头展开, 抽屉式延展于窗口下方 —— 非目标图层的不透明度滑块
 */
function onionSurface(p) {
    var state = p.state || {};
    var cfg = readCfg();
    var action = p.action;
    var value = p.value;

    if (action === "drawer") {
        // collapsible 展开/收起同步 (宿主自带 chevron 与 RP 本体展开动效)
        state.expanded = !!value;
    } else if (state.expanded == null) {
        // 长按入口的一次性展开预设
        var preset = tryInvoke("store.get", { key: "expand" });
        state.expanded = !!(preset && preset.value === "1");
        if (state.expanded) tryInvoke("store.delete", { key: "expand" });
    }

    if (action === "enabled") {
        toggleOnion(!!value);
    } else if (action === "dim") {
        cfg.dim = clamp(Number(value) / 100, 0, 0.9);
        writeCfg(cfg);
        if (cfg.enabled) applyOnion(0); // 强度变化重走流程 (快照不动, 原值安全)
    }
    cfg = readCfg();

    // ---- 第一层: 洋葱皮 (右侧开关) ----
    var items = [
        { type: "toggle", id: "enabled", label: "洋葱皮", value: cfg.enabled }
    ];

    // ---- 第二层: 折叠抽屉 (chevron 箭头附着于面板背景, RP 本体展开动效) ----
    var dimPct = Math.round(cfg.dim * 100);
    items.push(
        {
            type: "collapsible",
            id: "drawer",
            title: "淡化强度",
            expanded: !!state.expanded,
            items: [
                {
                    type: "slider",
                    id: "dim",
                    label: "非目标图层不透明度 (%)",
                    value: dimPct,
                    min: 0,
                    max: 90,
                    step: 5
                }
            ]
        }
    );

    return {
        tree: {
            width: 260,
            items: items
        },
        state: state
    };
}

// ---------------------------------------------------------------- 入口: 事件

/**
 * 图层切换 (规格 2): 重复流程 (流程尾部自带 20ms 状态核对)。
 * 锚定读引擎当前层 (不用 detail: UI 下标空间错位); 但引擎切层是异步排队的,
 * 事件到达时可能尚未生效, 先等它从上一锚定值变化到新目标再走流程 (否则会锚旧层,
 * 用户需要画一笔触发 layers.changed 才能纠正)。
 */
function onLayerActiveChanged(params) {
    try {
        var cfg = readCfg();
        if (!cfg.enabled) return { ok: true, skipped: true };
        var target = waitNewTarget();
        return { ok: true, result: applyOnion(0, target) };
    } catch (e) {
        host.log("onion-skin: active change failed:", e && e.message ? e.message : e);
        return { ok: false };
    }
}

/**
 * 其他图层事件 (新建/删除/属性/自触发): 结构变化后重新同步 (幂等增量写入,
 * 全到位时不发任何写), 同时兜住被宿主忙碌吞掉的切层事件 (drift 自愈)。
 */
function onLayersChanged(params) {
    try {
        var cfg = readCfg();
        if (!cfg.enabled) return { ok: true, skipped: true };
        var live = currentTarget();
        return { ok: true, result: applyOnion(0, live >= 0 ? live : null) };
    } catch (e) {
        host.log("onion-skin: layer change failed:", e && e.message ? e.message : e);
        return { ok: false };
    }
}

/** 退出/切换画布: 自动关闭并恢复原样 */
function onDocumentEvent(params) {
    try {
        var cfg = readCfg();
        var snap = readSnap();
        var hasSnap = false;
        for (var u in snap) {
            if (Object.prototype.hasOwnProperty.call(snap, u)) { hasSnap = true; break; }
        }
        if (!cfg.enabled && !hasSnap) return { ok: true, skipped: true };
        disableOnion();
        tryInvoke("ui.toast", { message: "已退出画布, 洋葱皮自动关闭并恢复图层" });
        return { ok: true };
    } catch (e) {
        host.log("onion-skin: document event failed:", e && e.message ? e.message : e);
        return { ok: false };
    }
}
