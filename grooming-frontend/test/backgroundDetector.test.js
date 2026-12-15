import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  backgroundDetectorSupported,
  startBackgroundDetector,
  WORKER_MAX_STRIKES,
} from '../src/lib/backgroundDetector.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const MODEL = { modelUrl: '/models/x/model.json', maxDimension: 320, minPoseScore: 0.15 };
const POSE = { keypoints: [{ name: 'nose', score: 0.9, x: 10, y: 20 }], score: 0.8, id: 1 };

// A stand-in for the worker: `answer` decides what it replies to each message.
function fakeWorker(answer) {
  const listeners = { message: [], error: [] };
  const worker = {
    sent: [],
    terminated: false,
    postMessage(message, transfer) {
      worker.sent.push({ message, transfer });
      queueMicrotask(() => answer(message, worker));
    },
    addEventListener: (type, listener) => listeners[type].push(listener),
    terminate: () => { worker.terminated = true; },
    reply: (data) => listeners.message.forEach((listener) => listener({ data })),
    crash: () => listeners.error.forEach((listener) => listener({})),
  };
  return worker;
}

const working = (message, worker) => {
  if (message.type === 'init') worker.reply({ type: 'ready' });
  if (message.type === 'estimate') worker.reply({ type: 'poses', id: message.id, poses: [POSE] });
};

function pageDetector() {
  const detector = {
    readings: 0,
    resets: 0,
    estimatePoses: async () => { detector.readings += 1; return [{ ...POSE, id: 99 }]; },
    tracker: { reset: () => { detector.resets += 1; } },
  };
  return detector;
}

const start = (worker, extra = {}) => startBackgroundDetector({
  createWorker: () => worker,
  model: MODEL,
  fallback: async () => null,
  toBitmap: async (input) => ({ bitmapOf: input }),
  ...extra,
});

test('only Chromium browsers with workers, off-screen canvases and WebAssembly use the background detector', () => {
  const chrome = {
    Worker: function Worker() {},
    OffscreenCanvas: function OffscreenCanvas() {},
    createImageBitmap: () => {},
    WebAssembly: {},
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' },
  };
  assert.equal(backgroundDetectorSupported(chrome), true);
  assert.equal(backgroundDetectorSupported({ ...chrome, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0' } }), true, 'Edge');
  assert.equal(backgroundDetectorSupported({ ...chrome, navigator: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' } }), false, 'the kiosk iPads keep the page detector');
  assert.equal(backgroundDetectorSupported({ ...chrome, navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1' } }), false, 'Chrome on an iPhone is Safari underneath');
  assert.equal(backgroundDetectorSupported({ ...chrome, OffscreenCanvas: undefined }), false);
  assert.equal(backgroundDetectorSupported({ ...chrome, Worker: undefined }), false);
  assert.equal(backgroundDetectorSupported({}), false, 'Node, where the tests run');
});

test('a picture goes to the worker as a transferred bitmap and its poses come back', async () => {
  const worker = fakeWorker(working);
  const detector = await start(worker);
  assert.ok(detector);
  assert.deepEqual(worker.sent[0].message, { type: 'init', ...MODEL });

  const canvas = { width: 270, height: 480 };
  const poses = await detector.estimatePoses(canvas, { maxPoses: 6 });
  assert.deepEqual(poses, [POSE]);
  const { message, transfer } = worker.sent[1];
  assert.equal(message.type, 'estimate');
  assert.equal(message.maxPoses, 6);
  assert.deepEqual(message.bitmap, { bitmapOf: canvas });
  assert.deepEqual(transfer, [message.bitmap], 'handed over, not copied');

  detector.tracker.reset();
  assert.deepEqual(worker.sent[2].message, { type: 'reset' });
});

test('answers are matched to their own request, whatever order they arrive in', async () => {
  const held = [];
  const worker = fakeWorker((message, self) => {
    if (message.type === 'init') self.reply({ type: 'ready' });
    if (message.type === 'estimate') held.push(message);
  });
  const detector = await start(worker);
  const first = detector.estimatePoses('a', { maxPoses: 1 });
  const second = detector.estimatePoses('b', { maxPoses: 1 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(held.length, 2);
  worker.reply({ type: 'poses', id: held[1].id, poses: [{ ...POSE, id: 2 }] });
  worker.reply({ type: 'poses', id: held[0].id, poses: [{ ...POSE, id: 1 }] });
  assert.equal((await first)[0].id, 1);
  assert.equal((await second)[0].id, 2);
});

test('a worker that cannot start gives nothing, so the page detector is loaded instead', async () => {
  const failing = fakeWorker((message, self) => { if (message.type === 'init') self.reply({ type: 'failed', message: 'no wasm' }); });
  assert.equal(await start(failing), null);
  assert.equal(failing.terminated, true);

  const crashing = fakeWorker((message, self) => { if (message.type === 'init') self.crash(); });
  assert.equal(await start(crashing), null);
  assert.equal(crashing.terminated, true);

  const silent = fakeWorker(() => {});
  assert.equal(await start(silent, { startTimeoutMs: 20 }), null, 'never ready within the time allowed');
  assert.equal(silent.terminated, true);

  assert.equal(await startBackgroundDetector({
    createWorker: () => { throw new Error('blocked'); },
    model: MODEL,
    fallback: async () => null,
  }), null);
});

test('one bad reading is only that reading; several in a row hand over to the page detector', async () => {
  let fail = true;
  const worker = fakeWorker((message, self) => {
    if (message.type === 'init') self.reply({ type: 'ready' });
    if (message.type === 'estimate') {
      self.reply(fail
        ? { type: 'error', id: message.id, message: 'bad frame' }
        : { type: 'poses', id: message.id, poses: [POSE] });
    }
  });
  const page = pageDetector();
  let loads = 0;
  const detector = await start(worker, { fallback: async () => { loads += 1; return page; } });

  await assert.rejects(detector.estimatePoses('a'), /bad frame/);
  fail = false;
  assert.deepEqual(await detector.estimatePoses('b'), [POSE], 'the worker carries on after one bad reading');
  assert.equal(loads, 0);

  fail = true;
  for (let i = 0; i < WORKER_MAX_STRIKES - 1; i += 1) await assert.rejects(detector.estimatePoses('c'));
  const taken = await detector.estimatePoses('d');
  assert.equal(taken[0].id, 99, 'the reading that hit the limit is answered by the page detector');
  assert.equal(worker.terminated, true);

  const sentBefore = worker.sent.length;
  await detector.estimatePoses('e');
  await detector.estimatePoses('f');
  assert.equal(worker.sent.length, sentBefore, 'nothing more is sent to the stopped worker');
  assert.equal(page.readings, 3);
  assert.equal(loads, 1, 'the page detector is loaded once');

  detector.tracker.reset();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(page.resets, 1);
});

test('a worker that crashes or stops answering mid-reading hands over to the page detector', async () => {
  const page = pageDetector();
  const crashing = fakeWorker((message, self) => {
    if (message.type === 'init') self.reply({ type: 'ready' });
    if (message.type === 'estimate') self.crash();
  });
  const first = await start(crashing, { fallback: async () => page });
  assert.equal((await first.estimatePoses('a'))[0].id, 99);
  assert.equal(crashing.terminated, true);

  const silent = fakeWorker((message, self) => { if (message.type === 'init') self.reply({ type: 'ready' }); });
  const second = await start(silent, { fallback: async () => page, readTimeoutMs: 20 });
  assert.equal((await second.estimatePoses('a'))[0].id, 99);
  assert.equal(silent.terminated, true);
});

test('with no page detector either, a reading fails and the camera shows its manual button', async () => {
  const worker = fakeWorker((message, self) => {
    if (message.type === 'init') self.reply({ type: 'ready' });
    if (message.type === 'estimate') self.crash();
  });
  const detector = await start(worker, { fallback: async () => null });
  await assert.rejects(detector.estimatePoses('a'), /no body detector/);
});

test('the detector loader tries the background worker first and keeps the page detector as the fallback', () => {
  const source = read('src/lib/fullBodyDetector.ts').replace(/\r\n/g, '\n');
  assert.match(source, /if \(backgroundDetectorSupported\(\)\) \{\s*const background = await startBackgroundDetector\(\{\s*createWorker: \(\) => new Worker\(new URL\('\.\/poseWorker\.ts', import\.meta\.url\), \{ type: 'module' \}\),\s*model: \{ modelUrl: MOVENET_MODEL_URL, maxDimension: MULTI_POSE_MAX_DIMENSION, minPoseScore: 0\.15 \},\s*fallback: loadPageDetector,\s*\}\);\s*if \(background\) return background;\s*\}\s*return await loadPageDetector\(\);/);
});

test('the worker runs the same model on the processor and never loads the graphics engines', () => {
  const worker = read('src/lib/poseWorker.ts');
  assert.match(worker, /tf\.setBackend\('wasm'\)/);
  assert.match(worker, /modelType: MULTIPOSE_LIGHTNING,\s*enableTracking: true,\s*multiPoseMaxDimension: request\.maxDimension,\s*minPoseScore: request\.minPoseScore,/);
  assert.match(worker, /loadMoveNet\(\{ \.\.\.config, modelUrl: request\.modelUrl \}\)/);
  assert.doesNotMatch(worker, /tfjs-backend-webgl|tfjs-backend-webgpu|from '@tensorflow-models\/pose-detection'/);
  assert.doesNotMatch(worker, /import\(/, 'no code splitting inside the worker');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies['@tensorflow/tfjs-backend-wasm'], pkg.dependencies['@tensorflow/tfjs-core'], 'the wasm engine matches the core version');
});
