// Generated chord loops with a regular percussion pulse. No third-party audio.
export function chordLoop(bpm, tonic, minor = false) {
  const rate = 16_000;
  const beat = 60 / bpm;
  const progression = minor
    ? [[0, 3, 7], [5, 8, 12], [0, 3, 7], [7, 11, 14], [0, 3, 7], [8, 12, 15], [7, 11, 14], [0, 3, 7]]
    : [[0, 4, 7], [5, 9, 12], [0, 4, 7], [7, 11, 14], [0, 4, 7], [9, 12, 16], [7, 11, 14], [0, 4, 7]];
  const samples = Math.round(beat * progression.length * 4 * rate);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36); buffer.writeUInt32LE(samples * 2, 40);
  const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
  for (let i = 0; i < samples; i++) {
    const time = i / rate;
    const beatPhase = time % beat;
    const chordPhase = time % (4 * beat);
    const chord = progression[Math.min(progression.length - 1, Math.floor(time / (4 * beat)))];
    const fade = Math.min(1, chordPhase * 60, (4 * beat - chordPhase) * 60);
    const bass = Math.sin(2 * Math.PI * hz(tonic + chord[0] - 12) * time) * 0.15;
    const harmony = chord.reduce((mix, note) => mix + Math.sin(2 * Math.PI * hz(tonic + note) * time) * 0.1, 0);
    const kick = Math.sin(2 * Math.PI * 72 * beatPhase) * Math.exp(-70 * beatPhase) * 0.5;
    buffer.writeInt16LE(Math.round((fade * (bass + harmony) + kick) * 32767), 44 + 2 * i);
  }
  return buffer;
}
