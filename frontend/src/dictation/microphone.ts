import resamplerUrl from './resampler.worklet.ts?worker&url';

export type Microphone = { close(): void };

export class MicrophoneError extends Error {}

/** The microphone as 16 kHz mono pieces, until `close`. */
export async function openMicrophone(onPiece: (samples: Float32Array) => void): Promise<Microphone> {
  if (!navigator.mediaDevices?.getUserMedia) throw new MicrophoneError('This browser cannot use the microphone here.');
  let stream: MediaStream;
  try {
    // The model learned from raw audio: the browser's own cleanup makes it hear worse.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (error) {
    const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
    const missing = error instanceof DOMException && error.name === 'NotFoundError';
    throw new MicrophoneError(denied ? 'Agentango cannot use the microphone. Allow it in the settings of your system or browser.' : missing ? 'No microphone was found.' : 'The microphone could not be opened.');
  }
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule(resamplerUrl);
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'dictation-resampler');
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => onPiece(data);
    source.connect(node);
    if (context.state === 'suspended') await context.resume();
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
    throw new MicrophoneError('The microphone could not be opened.');
  }
  return {
    close() {
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
    },
  };
}
