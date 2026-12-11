# Voice match: measuring it (Dec 11)

Goal (Gemini comparison, priority 2): during a lesson, only the student's voice counts. Not wired into Milo yet.

## What's here ($0, everything on your machine)
- `eval.py`: scores two open speaker models on your clips vs other voices: CAM++ (3D-Speaker) and ResNet34 (WeSpeaker), both Apache-2.0, run with onnxruntime.
- `test_voices.py`: makes 240 clips from 60 synthetic voices (Piper libritts_r, 904 speakers) as stand-in "other people".

## Setup
```
pip install onnxruntime kaldi-native-fbank soundfile soxr numpy "sherpa-onnx==1.12.40"
mkdir -p tools/voice/match/models && cd tools/voice/match/models
curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx
curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx
curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-libritts_r-medium.tar.bz2 && tar xjf vits-piper-en_US-libritts_r-medium.tar.bz2
cd ../../../.. && python3 tools/voice/match/test_voices.py && python3 tools/voice/match/eval.py
```
Clips are read from `~/Milo Logs/voice/jake` (or `MILO_VOICE_DIR`). Never commit clips, models or scores.

## First result (Jake's 150 clips vs 60 synthetic voices)
- ResNet34, full clip, enrolled on 10 near clips: 0 of 240 other-voice clips let in; Jake missed 0/90 near, 3/25 far, 3/25 noisy.
- Enrolled on 10 near + 3 far + 3 noisy: 0 of 240 let in; Jake missed 0 of the remaining 134. Margin +0.005 (thin).
- First 1.5 s only (about the "Milo" part): clearly worse (EER 4.2% vs 2.1%). Check the whole line, not just the name.
- CAM++ is close behind, a little worse on far/noisy.

## Not proven yet
- The other voices are synthetic and clean. Real people in the same room, on the same mic, will score closer to you. Needs real recordings (a roommate or friend, ~20 lines with `npm run voice:record`).
