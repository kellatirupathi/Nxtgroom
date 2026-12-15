// The page's side of the background body detection (lib/poseWorker.ts).
//
// It looks like the detector the cameras already use, so nothing about
// reading a frame changes: the picture is handed to the worker as a bitmap
// and the poses come back. If the worker cannot start, or stops answering,
// the detector that runs on the page takes over and the cameras carry on.
import type { Detector, Pose } from './fullBodyDetector.ts';

export type PoseWorkerRequest =
  | { type: 'init'; modelUrl: string; maxDimension: number; minPoseScore: number }
  | { type: 'estimate'; id: number; bitmap: ImageBitmap; maxPoses: number }
  | { type: 'reset' };

export type PoseWorkerReply =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  | { type: 'poses'; id: number; poses: Pose[] }
  | { type: 'error'; id: number; message: string };

export interface PoseWorkerPort {
  postMessage: (message: PoseWorkerRequest, transfer: Transferable[]) => void;
  addEventListener: (type: 'message' | 'error', listener: (event: { data?: unknown }) => void) => void;
  terminate: () => void;
}

export interface BackgroundDetectorOptions {
  createWorker: () => PoseWorkerPort;
  model: { modelUrl: string; maxDimension: number; minPoseScore: number };
  // The detector that runs on the page, for when the worker cannot be used.
  fallback: () => Promise<Detector | null>;
  toBitmap?: (input: unknown) => Promise<ImageBitmap>;
  startTimeoutMs?: number;
  readTimeoutMs?: number;
}

// Downloading the model on a slow connection is the long part of starting.
export const WORKER_START_TIMEOUT_MS = 45_000;
// A reading takes a fraction of a second; one this late is not coming.
export const WORKER_READ_TIMEOUT_MS = 8_000;
// This many readings in a row that the worker could not make, and the page
// detector takes over.
export const WORKER_MAX_STRIKES = 3;

type Scope = {
  Worker?: unknown;
  OffscreenCanvas?: unknown;
  createImageBitmap?: unknown;
  WebAssembly?: unknown;
  navigator?: { userAgent?: string };
};

// Chrome, Edge and the Android app (all Chromium), where the live picture
// stuttered. Safari on the iPad and iPhone keeps the detector on the page.
export function backgroundDetectorSupported(scope: Scope = globalThis as Scope): boolean {
  return typeof scope.Worker === 'function'
    && typeof scope.OffscreenCanvas === 'function'
    && typeof scope.createImageBitmap === 'function'
    && typeof scope.WebAssembly === 'object'
    && /\bChrome\/\d/.test(scope.navigator?.userAgent ?? '');
}

export async function startBackgroundDetector(options: BackgroundDetectorOptions): Promise<Detector | null> {
  const {
    createWorker,
    model,
    fallback,
    toBitmap = (input) => createImageBitmap(input as ImageBitmapSource),
    startTimeoutMs = WORKER_START_TIMEOUT_MS,
    readTimeoutMs = WORKER_READ_TIMEOUT_MS,
  } = options;

  let worker: PoseWorkerPort;
  try {
    worker = createWorker();
  } catch {
    return null;
  }

  type Waiting = { resolve: (poses: Pose[]) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
  const waiting = new Map<number, Waiting>();
  let nextId = 1;
  let strikes = 0;
  let dead = false;
  let replacement: Promise<Detector | null> | null = null;

  const settle = (id: number): Waiting | undefined => {
    const entry = waiting.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      waiting.delete(id);
    }
    return entry;
  };

  // The worker is finished: everything still waiting fails now, and the page
  // detector is loaded once for whoever asks next.
  const giveUp = (): Promise<Detector | null> => {
    if (!dead) {
      dead = true;
      try {
        worker.terminate();
      } catch {
      }
      for (const id of [...waiting.keys()]) settle(id)?.reject(new Error('the background detector stopped'));
    }
    replacement ||= fallback().catch(() => null);
    return replacement;
  };

  const started = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), startTimeoutMs);
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    worker.addEventListener('message', (event) => {
      const reply = event.data as PoseWorkerReply | undefined;
      if (reply?.type === 'ready') finish(true);
      else if (reply?.type === 'failed') finish(false);
      else if (reply?.type === 'poses') {
        strikes = 0;
        settle(reply.id)?.resolve(reply.poses);
      } else if (reply?.type === 'error') {
        strikes += 1;
        settle(reply.id)?.reject(new Error(reply.message));
      }
    });
    worker.addEventListener('error', () => {
      finish(false);
      void giveUp();
    });
  });

  try {
    worker.postMessage({ type: 'init', ...model }, []);
  } catch {
    try {
      worker.terminate();
    } catch {
    }
    return null;
  }
  if (!(await started) || dead) {
    dead = true;
    try {
      worker.terminate();
    } catch {
    }
    return null;
  }

  const ask = (bitmap: ImageBitmap, maxPoses: number): Promise<Pose[]> => new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    const timer = setTimeout(() => {
      strikes = WORKER_MAX_STRIKES;
      settle(id)?.reject(new Error('the background detector did not answer'));
    }, readTimeoutMs);
    waiting.set(id, { resolve, reject, timer });
    try {
      worker.postMessage({ type: 'estimate', id, bitmap, maxPoses }, [bitmap]);
    } catch (error) {
      strikes += 1;
      settle(id)?.reject(error as Error);
    }
  });

  const onPage = async (): Promise<Detector> => {
    const detector = await giveUp();
    if (!detector) throw new Error('no body detector is available');
    return detector;
  };

  return {
    estimatePoses: async (input, config) => {
      if (dead || strikes >= WORKER_MAX_STRIKES) return (await onPage()).estimatePoses(input, config);
      const bitmap = await toBitmap(input);
      try {
        return await ask(bitmap, config?.maxPoses ?? 1);
      } catch (error) {
        if (dead || strikes >= WORKER_MAX_STRIKES) return (await onPage()).estimatePoses(input, config);
        throw error;
      }
    },
    tracker: {
      reset: () => {
        if (dead || strikes >= WORKER_MAX_STRIKES) {
          void replacement?.then((detector) => detector?.tracker?.reset?.());
          return;
        }
        try {
          worker.postMessage({ type: 'reset' }, []);
        } catch {
        }
      },
    },
    dispose: () => {
      if (dead) return;
      dead = true;
      try {
        worker.terminate();
      } catch {
      }
      for (const id of [...waiting.keys()]) settle(id)?.reject(new Error('the background detector was closed'));
    },
  };
}
