/**
 * Quản lý AudioContext, quyền micro và các nút dùng chung.
 *
 * **iOS / Safari:** `AudioContext` chỉ được phép chạy sau cử chỉ người dùng.
 * Gọi `initAudio()` trực tiếp trong handler `click`/`touchend` (không bọc `setTimeout`),
 * và giữ thứ tự: tạo context → `resume()` ngay → sau đó mới `await getUserMedia`.
 */

/** @type {AudioContext | null} */
let sharedContext = null;

/** @type {MediaStream | null} */
let sharedStream = null;

/** @type {HTMLButtonElement | null} */
let resumeButton = null;

/** @type {(() => void) | null} */
let resumeStateListener = null;

const RAW_MIC_CONSTRAINTS = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
  },
};

/** Ẩn nút Resume khi đang ở tab không dùng audio (vd Simulator). */
let resumeUiSuppressed = false;

/**
 * @param {number} n
 * @returns {boolean}
 */
function isPowerOfTwoInRange(n) {
  return Number.isInteger(n) && n >= 32 && n <= 32768 && (n & (n - 1)) === 0;
}

function createPreferredAudioContext() {
  try {
    return new AudioContext({ sampleRate: 48000 });
  } catch {
    return new AudioContext();
  }
}

function syncResumeButtonVisibility(context) {
  if (!resumeButton) return;
  if (resumeUiSuppressed) {
    resumeButton.hidden = true;
    resumeButton.setAttribute('aria-hidden', 'true');
    return;
  }
  const suspended = context.state === 'suspended';
  resumeButton.hidden = !suspended;
  resumeButton.setAttribute('aria-hidden', suspended ? 'false' : 'true');
}

/**
 * Tab không dùng real-time audio: luôn ẩn nút Resume để tránh chồng UI.
 * @param {boolean} suppress
 */
export function setResumeUiSuppressed(suppress) {
  resumeUiSuppressed = suppress;
  if (!resumeButton) return;
  if (suppress) {
    resumeButton.hidden = true;
    resumeButton.setAttribute('aria-hidden', 'true');
  } else if (sharedContext) {
    syncResumeButtonVisibility(sharedContext);
  }
}

/**
 * Nút “Resume” khi context bị suspended (tab nền, policy trình duyệt, v.v.).
 * @param {AudioContext} context
 */
function ensureResumeUi(context) {
  if (resumeButton) {
    syncResumeButtonVisibility(context);
    return;
  }

  resumeButton = document.createElement('button');
  resumeButton.type = 'button';
  resumeButton.id = 'audio-resume';
  resumeButton.className = 'ghost-button audio-resume';
  resumeButton.textContent = 'Resume audio';
  resumeButton.setAttribute('aria-live', 'polite');
  resumeButton.title = 'Khởi động lại audio engine (trình duyệt đã tạm dừng)';

  resumeButton.addEventListener('click', async () => {
    try {
      await context.resume();
    } catch {
      /* ignore */
    }
    syncResumeButtonVisibility(context);
  });

  const header = document.querySelector('.app-header');
  if (header) {
    header.appendChild(resumeButton);
  } else {
    document.body.appendChild(resumeButton);
  }

  resumeStateListener = () => syncResumeButtonVisibility(context);
  context.addEventListener('statechange', resumeStateListener);

  syncResumeButtonVisibility(context);
}

/**
 * Dừng track micro đang giữ.
 */
function stopSharedStream() {
  if (!sharedStream) return;
  for (const track of sharedStream.getTracks()) {
    track.stop();
  }
  sharedStream = null;
}

/**
 * Giải phóng luồng micro (dừng mọi track). Giữ AudioContext để tab khác vẫn dùng synth/phát được.
 */
export function releaseSharedMic() {
  stopSharedStream();
}

/**
 * Tạo hoặc trả về AudioContext dùng chung (không mở micro).
 * Gọi trong handler người dùng trước khi phát Oscillator nếu chưa bấm Start Audio.
 *
 * @returns {AudioContext}
 */
export function ensureAudioContext() {
  if (!sharedContext) {
    sharedContext = createPreferredAudioContext();
  }
  ensureResumeUi(sharedContext);
  void sharedContext.resume();
  return sharedContext;
}

/**
 * Khởi tạo (hoặc tái dùng) AudioContext và mở luồng micro.
 * Nên gọi từ handler người dùng (đặc biệt trên iOS).
 *
 * @returns {Promise<{ context: AudioContext, stream: MediaStream }>}
 */
export async function initAudio() {
  ensureAudioContext();

  /* Giữ user gesture: resume trước mọi await dài. */
  void sharedContext.resume();

  stopSharedStream();

  try {
    sharedStream = await navigator.mediaDevices.getUserMedia(RAW_MIC_CONSTRAINTS);
  } catch {
    /* Retry with simpler constraints on devices that reject the detailed audio profile. */
    sharedStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }

  await sharedContext.resume();
  syncResumeButtonVisibility(sharedContext);

  return { context: sharedContext, stream: sharedStream };
}

/**
 * Tạo AnalyserNode gắn với context đã `initAudio()`.
 *
 * @param {number} [fftSize=2048] — lũy thừa của 2 trong [32, 32768]
 * @returns {AnalyserNode}
 */
export function createAnalyser(fftSize = 2048) {
  if (!sharedContext) {
    throw new Error('createAnalyser: gọi initAudio() trước');
  }
  if (!isPowerOfTwoInRange(fftSize)) {
    throw new RangeError(
      'createAnalyser: fftSize phải là lũy thừa của 2 từ 32 đến 32768',
    );
  }

  const analyser = sharedContext.createAnalyser();
  analyser.fftSize = fftSize;
  analyser.smoothingTimeConstant = 0.35;
  return analyser;
}

/**
 * Dựng các nút dùng chung cho chuỗi micro → xử lý → loa (các tab sau nối thêm).
 *
 * @param {AudioContext} context
 * @param {MediaStream} stream
 * @returns {{
 *   context: AudioContext,
 *   stream: MediaStream,
 *   input: MediaStreamAudioSourceNode,
 *   masterGain: GainNode,
 *   connectThroughGain: (destination: AudioNode) => void,
 *   disconnectAll: () => void,
 * }}
 */
/**
 * @returns {AudioContext | null}
 */
export function getSharedAudioContext() {
  return sharedContext;
}

/**
 * Luồng micro hiện giữ sau `initAudio()` / `ensureMicStream()` (hoặc null).
 * @returns {MediaStream | null}
 */
export function getSharedMediaStream() {
  return sharedStream;
}

/**
 * Còn track âm thanh đang live (đã Start Audio thành công).
 * @returns {boolean}
 */
export function hasLiveMicStream() {
  if (!sharedStream) return false;
  return sharedStream.getTracks().some(
    (t) => t.kind === "audio" && t.readyState === "live",
  );
}

/**
 * Đảm bảo có micro: tái dùng luồng đã mở nếu còn live (không gọi getUserMedia lại).
 * Dùng sau khi người dùng đã bấm Start Audio rồi chuyển tab — các panel có thể nối muộn.
 *
 * @returns {Promise<{ context: AudioContext, stream: MediaStream }>}
 */
export async function ensureMicStream() {
  ensureAudioContext();
  if (!sharedContext) {
    throw new Error("ensureMicStream: không có AudioContext");
  }

  void sharedContext.resume();

  if (hasLiveMicStream()) {
    await sharedContext.resume();
    syncResumeButtonVisibility(sharedContext);
    return { context: sharedContext, stream: sharedStream };
  }

  return initAudio();
}

/**
 * Tạm dừng context dùng chung (tiết kiệm CPU khi không có tab real-time).
 * @returns {Promise<void>}
 */
export async function suspendSharedAudioContext() {
  if (!sharedContext || sharedContext.state !== 'running') return;
  try {
    await sharedContext.suspend();
  } catch {
    /* ignore */
  }
  syncResumeButtonVisibility(sharedContext);
}

/**
 * Khôi phục context (khi vào tab cần audio).
 * @returns {Promise<void>}
 */
export async function resumeSharedAudioContext() {
  if (!sharedContext || sharedContext.state !== 'suspended') return;
  try {
    await sharedContext.resume();
  } catch {
    /* ignore */
  }
  syncResumeButtonVisibility(sharedContext);
}

export function createAudioGraph(context, stream) {
  const input = context.createMediaStreamSource(stream);
  const masterGain = context.createGain();
  masterGain.gain.value = 1;

  return {
    context,
    stream,
    input,
    masterGain,
    connectThroughGain(destination) {
      input.disconnect();
      masterGain.disconnect();
      input.connect(masterGain);
      masterGain.connect(destination);
    },
    disconnectAll() {
      try {
        input.disconnect();
      } catch {
        /* ignore */
      }
      try {
        masterGain.disconnect();
      } catch {
        /* ignore */
      }
    },
  };
}
