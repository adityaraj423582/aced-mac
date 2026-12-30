import { loudness } from '../interview/ear';

/**
 * Frames (20 ms each) that may be waiting for the main process: ten seconds. A screenshot alone
 * blocks it for over a second on some computers, and that must cost a moment's delay, not the
 * interview.
 */
const MAX_WAITING_FRAMES = 500;

export class SystemCapture {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private worklet: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private gain: GainNode | null = null;
  private stopped = false;
  private pending = 0;
  private completed = 0;
  private warning?: ReturnType<typeof setTimeout>;
  constructor(
    private id: string,
    private fail: (message: string) => void,
    private heard: () => void,
    /** How loud each piece of the call's sound is, from 0 to 1. */
    private level: (loud: number) => void,
  ) {}
  async start() {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: { frameRate: 1 },
      });
      this.stream = stream;
      if (this.stopped) {
        this.stop();
        return;
      }
      if (!stream.getAudioTracks().length)
        throw new Error(
          'The call’s sound could not be opened. Check your default playback device.',
        );
      for (const track of stream.getTracks())
        track.addEventListener('ended', () => {
          if (!this.stopped) this.fail('System capture ended. Start again to resume.');
        });
      const context = new AudioContext();
      this.context = context;
      await context.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
      if (this.stopped) {
        this.stop();
        return;
      }
      this.source = context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      this.worklet = new AudioWorkletNode(context, 'pcm-worklet', {
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { channelCount: 1, framesPerChunk: 320, targetSampleRate: 16000 },
      });
      this.gain = context.createGain();
      this.gain.gain.value = 0;
      let detected = false;
      this.warning = setTimeout(() => {
        if (!detected) this.heard();
      }, 20000);
      this.worklet.port.onmessage = (event: MessageEvent<{ buffer: ArrayBuffer }>) => {
        if (this.stopped) return;
        const bytes = event.data.buffer;
        if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== 640) return;
        if (!detected && new Int16Array(bytes).some((value) => Math.abs(value) > 300)) {
          detected = true;
          clearTimeout(this.warning);
        }
        this.level(loudness(new Int16Array(bytes)));
        if (this.pending >= MAX_WAITING_FRAMES) {
          this.fail('Audio processing fell behind. Stop and restart the session.');
          return;
        }
        this.pending++;
        const started = performance.now();
        void window.aced
          .pcm(this.id, bytes)
          .then(() => {
            if (++this.completed % 50 === 0)
              window.aced.pcmTiming?.(Math.round((performance.now() - started) * 100) / 100);
          })
          .catch(() => {
            if (!this.stopped) this.fail('The call’s sound could not be sent on.');
          })
          .finally(() => this.pending--);
      };
      this.worklet.onprocessorerror = () => this.fail('Audio processing stopped. Start again.');
      this.source.connect(this.worklet);
      this.worklet.connect(this.gain);
      this.gain.connect(context.destination);
      await context.resume();
    } catch (error) {
      this.stop();
      throw error;
    }
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.warning);
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.port.close();
      this.worklet.disconnect();
    }
    this.source?.disconnect();
    this.gain?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => {});
    this.worklet = null;
    this.source = null;
    this.gain = null;
    this.context = null;
    this.stream = null;
  }
}
