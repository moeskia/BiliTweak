"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { connect } = require("../tools/cdp");
const selftest = require("../tools/cdp-selftest").__test;

const cdpEvalSource = fs.readFileSync(path.join(__dirname, "..", "tools", "cdp-eval.js"), "utf8");

class FakeWebSocket {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.closed = true;
    if (this.onclose) this.onclose();
  }

  open() {
    if (this.onopen) this.onopen();
  }

  message(value) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(value) });
  }

  error() {
    if (this.onerror) this.onerror(new Error("fake websocket error"));
  }
}

function installGlobals(t, targets, WebSocketClass = FakeWebSocket) {
  const oldFetch = global.fetch;
  const oldWebSocket = global.WebSocket;
  const oldMatch = process.env.MATCH;
  global.fetch = async () => ({ ok: true, json: async () => targets });
  global.WebSocket = WebSocketClass;
  process.env.MATCH = "index\\.html";
  FakeWebSocket.instances = [];
  t.after(() => {
    global.fetch = oldFetch;
    global.WebSocket = oldWebSocket;
    if (oldMatch === undefined) delete process.env.MATCH;
    else process.env.MATCH = oldMatch;
  });
}

test("cdp connect falls back to a page, never a worker", async (t) => {
  installGlobals(t, [
    { type: "service_worker", url: "worker.js", webSocketDebuggerUrl: "ws://worker" },
    { type: "page", url: "other.html", webSocketDebuggerUrl: "ws://page" },
  ], class extends FakeWebSocket {
    constructor(url) {
      super(url);
      setTimeout(() => this.open(), 0);
    }
  });

  const connection = await connect(null, true, { fetchTimeoutMs: 100, handshakeTimeoutMs: 100 });
  try {
    assert.equal(FakeWebSocket.instances[0].url, "ws://page");
  } finally {
    connection.close();
  }
});

test("cdp connect bounds a hung target-list fetch", async (t) => {
  const oldFetch = global.fetch;
  global.fetch = () => new Promise(() => {});
  t.after(() => { global.fetch = oldFetch; });

  await assert.rejects(
    connect(null, false, { fetchTimeoutMs: 20, handshakeTimeoutMs: 100 }),
    /target list timeout/
  );
});

test("cdp connect bounds WebSocket handshake and rejects pending commands on close", async (t) => {
  installGlobals(t, [
    { type: "page", url: "index.html", webSocketDebuggerUrl: "ws://target" },
  ]);

  await assert.rejects(
    connect(null, false, { fetchTimeoutMs: 100, handshakeTimeoutMs: 20 }),
    /handshake timeout/
  );

  installGlobals(t, [
    { type: "page", url: "index.html", webSocketDebuggerUrl: "ws://target" },
  ], class extends FakeWebSocket {
    constructor(url) {
      super(url);
      setTimeout(() => this.open(), 0);
    }
  });
  const connection = await connect(null, false, { fetchTimeoutMs: 100, handshakeTimeoutMs: 100 });
  const socket = FakeWebSocket.instances[0];
  try {
    await assert.rejects(connection.send("Test.command", {}, 20), /command timeout/);
    const pending = connection.send("Test.pending", {}, 1000);
    socket.close();
    await assert.rejects(pending, /closed/);
  } finally {
    connection.close();
  }
});

test("cdp drain waits for the actual reply to a timed-out command", async (t) => {
  installGlobals(t, [
    { type: "page", url: "index.html", webSocketDebuggerUrl: "ws://target" },
  ], class extends FakeWebSocket {
    constructor(url) {
      super(url);
      setTimeout(() => this.open(), 0);
    }
  });
  const connection = await connect(null, false, { fetchTimeoutMs: 100, handshakeTimeoutMs: 100 });
  const socket = FakeWebSocket.instances[0];
  try {
    const command = connection.send("Delayed.command", {}, 10);
    await assert.rejects(command, /command timeout/);
    const drained = connection.drain(100);
    setTimeout(() => socket.message({ id: 1, result: { ok: true } }), 25);
    await drained;
  } finally {
    connection.close();
  }
});

test("cdp-eval clears its evaluate race timer after success", async () => {
  const timers = [];
  let output = "";
  let closed = false;
  const context = {
    console: {
      log: (value) => { output += String(value) + "\n"; },
      error: (value) => { output += "ERR " + String(value) + "\n"; },
    },
    process: { argv: ["node", "cdp-eval.js", "1+1"], exitCode: 0 },
    require: (id) => {
      if (id !== "./cdp") throw new Error("unexpected require " + id);
      return {
        connect: async () => ({ send: async () => ({}), close: () => { closed = true; } }),
        evaluate: async () => ({ value: "ok" }),
      };
    },
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    },
  };
  vm.createContext(context);
  vm.runInContext(cdpEvalSource, context, { filename: "cdp-eval.js" });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(output, "ok\n");
  assert.equal(closed, true);
  assert.equal(timers.filter((timer) => timer.ms === 30000 && !timer.cleared).length, 0);
});

test("selftest check cancels late mutations after a timeout", async () => {
  const fakeMain = {
    send: async () => ({ result: { result: { value: true } } }),
    close: () => {},
  };
  selftest.setTestState({ main: fakeMain, settings: {}, snapshot: {}, hash: "#/page/home/recommends" });
  let lateMutation = false;
  const oldLog = console.log;
  console.log = () => {};
  try {
    await assert.rejects(selftest.runCheck("late-mutation", async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      await selftest.setData({ late: true });
      lateMutation = true;
    }, { timeoutMs: 10, settleMs: 20 }), /aborted/);
  } finally {
    console.log = oldLog;
  }
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(lateMutation, false);
});

test("selftest drains a delayed native command before allowing restore", async () => {
  const events = [];
  let resolveNative;
  const nativeReply = new Promise((resolve) => { resolveNative = resolve; });
  let restoring = false;
  const fakeMain = {
    send: (method, params) => {
      if (method !== "Runtime.evaluate") return Promise.resolve({});
      const expression = params.expression;
      if (expression.includes("store/setData")) {
        if (!restoring && expression.includes('"late":true')) {
          events.push("late-native-start");
          return nativeReply.then(() => {
            events.push("late-native-reply");
            return { result: { result: { value: true } } };
          });
        }
        events.push("restore-set");
        return Promise.resolve({ result: { result: { value: true } } });
      }
      if (expression.includes("store/getData")) {
        return Promise.resolve({ result: { result: { value: { a: 1, b: 2 } } } });
      }
      if (expression.includes("location.hash")) {
        return Promise.resolve({ result: { result: { value: "#/page/settings" } } });
      }
      return Promise.resolve({ result: { result: { value: true } } });
    },
    drain: () => nativeReply.then(() => {}),
    close: () => {},
  };
  selftest.setTestState({
    main: fakeMain,
    settings: { a: 1 },
    snapshot: { a: 1, b: 2 },
    hash: "#/page/settings",
  });
  const oldLog = console.log;
  console.log = () => {};
  let check;
  try {
    check = selftest.runCheck("delayed-native", async () => {
      await selftest.setData({ late: true });
    }, { timeoutMs: 10, settleMs: 100, drainMs: 200 });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(events, ["late-native-start"]);
    resolveNative();
    await check;
  } finally {
    console.log = oldLog;
  }
  restoring = true;
  await selftest.restoreState();
  assert.ok(events.indexOf("late-native-reply") < events.indexOf("restore-set"));
});

test("selftest closes the socket even when setup has no settings", () => {
  let closes = 0;
  selftest.setTestState({ main: { close: () => { closes += 1; } }, settings: null });
  selftest.closeMain();
  assert.equal(closes, 1);
});

test("selftest restores the exact original hash and settings", async () => {
  const expressions = [];
  const fakeMain = {
    send: async (method, params) => {
      if (method !== "Runtime.evaluate") return {};
      expressions.push(params.expression);
      if (params.expression.includes("store/getData")) {
        return { result: { result: { value: { a: 1, b: 2 } } } };
      }
      if (params.expression.includes("location.hash")) {
        return { result: { result: { value: "#/page/settings" } } };
      }
      return { result: { result: { value: true } } };
    },
    close: () => {},
  };
  selftest.setTestState({
    main: fakeMain,
    settings: { a: 1 },
    snapshot: { a: 1, b: 2 },
    hash: "#/page/settings",
  });

  await selftest.restoreState();

  assert.ok(expressions.some((expression) => expression.includes('location.hash = "#/page/settings"')));
  assert.ok(expressions.some((expression) => expression.includes("store/setData")));
});
