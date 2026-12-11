import sherpa_onnx, soundfile as sf, random, os
OUT=os.environ.get('MILO_VM_TEST_VOICES', 'tools/voice/match/test-voices')
os.makedirs(OUT, exist_ok=True)
d='' + os.environ.get('MILO_VM_MODELS', 'tools/voice/match/models/') + 'vits-piper-en_US-libritts_r-medium'
cfg=sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=f'{d}/en_US-libritts_r-medium.onnx',tokens=f'{d}/tokens.txt',data_dir=f'{d}/espeak-ng-data'),num_threads=2))
tts=sherpa_onnx.OfflineTts(cfg)
print('speakers',tts.num_speakers)
lines=["Milo, what's due this week?","Hey Milo, can you teach me problem twenty two?","Next part.","Why do we subtract the salvage value?","What do you want for dinner?","Did you see the game last night?","Stop.","Okay, back to the homework."]
random.seed(7)
spk=random.sample(range(tts.num_speakers),60)
for s in spk:
    for i,l in enumerate(random.sample(lines,4)):
        a=tts.generate(l,sid=s,speed=1.0)
        sf.write(f'{OUT}/s{s:03d}-{i}.wav',a.samples,a.sample_rate)
print('done')
