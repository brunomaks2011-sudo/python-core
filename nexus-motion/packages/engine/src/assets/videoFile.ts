/**
 * Reading video files directly (mediabunny takes the file apart, WebCodecs decodes): every
 * picture for renders, the sound, and facts that media elements do not tell. Files that
 * this runtime cannot read give null; media elements may still be able to play them.
 */
import { ADTS, AudioBufferSink, EncodedPacketSink, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, UrlSource, VideoSampleSink, WAVE, WEBM, type InputVideoTrack, type VideoSample } from 'mediabunny';

/** Reads only the parts of the file that are needed. */
function openFile(url: string): Input {
  return new Input({
    source: new UrlSource(url, { getRetryDelay: (tries) => (tries < 3 ? 0.2 * 2 ** tries : null) }),
    formats: [MP4, QTFF, WEBM, MATROSKA, MP3, WAVE, OGG, FLAC, ADTS],
  });
}

/** Files store rounded times (WebM: whole milliseconds), so a picture may seem to start just after its moment. */
const ROUNDING = 1e-3;

/** The pictures of a video, for a playhead that mostly moves forward: each one is decoded once. */
export class VideoReader {
  private readonly sink: VideoSampleSink;
  private readonly packets: EncodedPacketSink;
  private samples: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private current: VideoSample | null = null;
  private upcoming: VideoSample | null = null;
  /** Where the samples were asked to begin, as long as `current` is the first of them. */
  private begun = Infinity;
  private last: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly input: Input,
    track: InputVideoTrack,
    /** Seconds, sound included. */
    readonly duration: number,
  ) {
    this.sink = new VideoSampleSink(track);
    this.packets = new EncodedPacketSink(track);
  }

  static async open(url: string): Promise<VideoReader | null> {
    const input = openFile(url);
    try {
      const track = await input.getPrimaryVideoTrack();
      if (track && (await track.canDecode())) return new VideoReader(input, track, await input.computeDuration());
    } catch {
      /* not a file it understands */
    }
    input.dispose();
    return null;
  }

  /** The picture shown at `time`. The reader closes it when a later call moves on. */
  at(time: number): Promise<VideoSample | null> {
    const next = this.last.then(() => this.find(time + ROUNDING));
    this.last = next.catch(() => {});
    return next;
  }

  private async find(time: number): Promise<VideoSample | null> {
    if (!this.samples || time < Math.min(this.begun, this.current?.timestamp ?? Infinity) || (await this.canSkipTo(time))) {
      await this.stop();
      this.samples = this.sink.samples(time);
      this.begun = time;
      this.current = await this.read();
      this.upcoming = await this.read();
    }
    while (this.upcoming && this.upcoming.timestamp <= time) {
      this.current?.close();
      this.current = this.upcoming;
      this.begun = Infinity;
      this.upcoming = await this.read();
    }
    return this.current;
  }

  /** After a jump forward: does a key frame allow to leave out what is in between? */
  private async canSkipTo(time: number): Promise<boolean> {
    if (!this.upcoming || time - this.upcoming.timestamp < 1) return false;
    const key = await this.packets.getKeyPacket(time, { metadataOnly: true });
    return !!key && key.timestamp > this.upcoming.timestamp;
  }

  private async read(): Promise<VideoSample | null> {
    const r = await this.samples!.next();
    return r.done ? null : r.value;
  }

  private async stop(): Promise<void> {
    this.current?.close();
    this.upcoming?.close();
    this.current = this.upcoming = null;
    const old = this.samples;
    this.samples = null;
    await old?.return();
  }

  close(): void {
    void this.last.then(() => this.stop()).finally(() => this.input.dispose());
  }
}

/** The sound of a video without reading its pictures. Null when there is none this runtime can decode. */
export async function readSoundtrack(url: string): Promise<AudioBuffer | null> {
  const input = openFile(url);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return null;
    const rate = await track.getSampleRate();
    const channels = await track.getNumberOfChannels();
    const length = Math.ceil((await track.computeDuration()) * rate);
    if (!(length > 0)) return null;
    const out = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: rate });
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
      if (buffer.sampleRate !== rate) return null; // changes on the way
      // the first samples may lie before the start: codecs need a run-up
      const at = Math.round(timestamp * rate);
      const skip = Math.max(0, -at);
      if (skip >= buffer.length || at >= length) continue;
      for (let c = 0; c < channels; c++) {
        const data = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1));
        out.copyToChannel(skip ? data.subarray(skip) : data, c, at + skip);
      }
    }
    return out;
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/**
 * The sound of a file from beginning to end, piece by piece, one list of samples per channel.
 * False when there is none that this runtime can decode.
 */
export async function eachSound(url: string, take: (piece: Float32Array[], sampleRate: number) => Promise<void> | void): Promise<boolean> {
  const input = openFile(url);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return false;
    const rate = await track.getSampleRate();
    const second = Math.round(rate);
    /** Samples given so far. */
    let given = 0;
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
      if (buffer.sampleRate !== rate) return false; // changes on the way
      const off = Math.round(timestamp * rate) - given;
      // files round their times: a little more or less is not a gap
      const jump = !given || Math.abs(off) > second / 50 ? off : 0;
      for (let gap = Math.min(jump, second * 3600); gap > 0; gap -= second) await take([new Float32Array(Math.min(gap, second))], rate);
      const skip = Math.max(0, -jump);
      given += Math.max(0, jump);
      if (skip >= buffer.length) continue;
      await take(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).subarray(skip)), rate);
      given += buffer.length - skip;
    }
    return given > 0;
  } catch {
    return false;
  } finally {
    input.dispose();
  }
}

export interface VideoFacts {
  duration: number;
  hasAudio: boolean;
  fps?: number;
  /** Its pictures can have transparent parts. */
  transparent?: boolean;
}

/** What the file says about itself. Null when it cannot be read. */
export async function videoFacts(url: string): Promise<VideoFacts | null> {
  const input = openFile(url);
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) return null;
    const { averagePacketRate: rate } = await video.computePacketStats(200);
    return {
      duration: await input.computeDuration(),
      hasAudio: !!(await input.getPrimaryAudioTrack()),
      fps: Number.isFinite(rate) && rate > 0 ? Math.round(rate * 1000) / 1000 : undefined,
      transparent: (await video.canBeTransparent()) || undefined,
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
