// The body detection, run away from the page.
//
// On the page the pose model runs on the graphics chip (WebGL), the same chip
// that draws the live camera picture, so on a phone every reading froze the
// picture for a moment. Here the same model runs on the processor
// (WebAssembly) in a background worker: the page and the graphics chip are
// left to the camera picture. lib/backgroundDetector.ts talks to this file.
import * as tf from '@tensorflow/tfjs-core';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
// Only the MoveNet part of the pose library: the whole package would bring
// the WebGL and WebGPU engines into this file, which never uses them.
import { load as loadMoveNet } from '@tensorflow-models/pose-detection/dist/movenet/detector';
import { MULTIPOSE_LIGHTNING } from '@tensorflow-models/pose-detection/dist/movenet/constants';
import plainWasm from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url';
import simdWasm from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url';
import threadedWasm from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url';
import type { PoseWorkerReply, PoseWorkerRequest } from './backgroundDetector.ts';

type WorkerScope = {
  postMessage: (message: PoseWorkerReply) => void;
  addEventListener: (type: 'message', listener: (event: { data: PoseWorkerRequest }) => void) => void;
};
type Detector = Awaited<ReturnType<typeof loadMoveNet>>;

const scope = self as unknown as WorkerScope;
let detector: Detector | null = null;
let canvas: OffscreenCanvas | null = null;

function describe(error: unknown): string {
  return String((error as { message?: unknown })?.message ?? error).slice(0, 200);
}

// The picture arrives as a bitmap; the model wants its pixels.
function pixelsOf(bitmap: ImageBitmap): ImageData {
  canvas ||= new OffscreenCanvas(bitmap.width, bitmap.height);
  if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
  if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no 2d context in the worker');
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
}

async function start(request: Extract<PoseWorkerRequest, { type: 'init' }>): Promise<void> {
  setWasmPaths({
    'tfjs-backend-wasm.wasm': plainWasm,
    'tfjs-backend-wasm-simd.wasm': simdWasm,
    'tfjs-backend-wasm-threaded-simd.wasm': threadedWasm,
  });
  if (!(await tf.setBackend('wasm'))) throw new Error('the wasm backend did not start');
  await tf.ready();
  const config = {
    modelType: MULTIPOSE_LIGHTNING,
    enableTracking: true,
    multiPoseMaxDimension: request.maxDimension,
    minPoseScore: request.minPoseScore,
  };
  try {
    detector = await loadMoveNet({ ...config, modelUrl: request.modelUrl });
  } catch {
    detector = await loadMoveNet(config);
  }
  // One blank reading, so the first real one is not the slow one, and so a
  // worker that cannot read pixels says so now instead of at the camera.
  const blank = new OffscreenCanvas(request.maxDimension, request.maxDimension);
  blank.getContext('2d')?.fillRect(0, 0, blank.width, blank.height);
  await detector.estimatePoses(pixelsOf(blank.transferToImageBitmap()), { maxPoses: 1 });
  (detector as { tracker?: { reset?: () => void } }).tracker?.reset?.();
}

scope.addEventListener('message', (event) => {
  const request = event.data;
  if (request.type === 'init') {
    start(request).then(
      () => scope.postMessage({ type: 'ready' }),
      (error) => scope.postMessage({ type: 'failed', message: describe(error) }),
    );
    return;
  }
  if (request.type === 'reset') {
    (detector as { tracker?: { reset?: () => void } } | null)?.tracker?.reset?.();
    return;
  }
  const { id, bitmap, maxPoses } = request;
  (async () => {
    if (!detector) throw new Error('the detector has not started');
    let image: ImageData;
    try {
      image = pixelsOf(bitmap);
    } finally {
      bitmap.close();
    }
    const poses = await detector.estimatePoses(image, { maxPoses });
    return poses.map((pose) => ({
      keypoints: pose.keypoints.map(({ name, score, x, y }) => ({ name, score, x, y })),
      score: pose.score,
      id: pose.id,
    }));
  })().then(
    (poses) => scope.postMessage({ type: 'poses', id, poses }),
    (error) => scope.postMessage({ type: 'error', id, message: describe(error) }),
  );
});
