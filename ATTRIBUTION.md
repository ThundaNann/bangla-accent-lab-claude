# Credits and licences for the audio

Everything in `audio/` is adapted from the sources below and is shared under the same licence, [Creative Commons Attribution-ShareAlike 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The clips were trimmed, volume-levelled and, for the files ending in `s`, slowed down.

## Real recordings

- **Words and short phrases** (`r-*.mp3`, `real.mp3`, `reals.mp3`, `every.mp3`, `everys.mp3`): cut from the [Large Bengali ASR training data set, OpenSLR 53](https://www.openslr.org/53/), by Google. CC BY-SA 4.0.
- **Full sentences** (the sentence lines marked "Real recording" in the Shadow tab, timed in `data.js`): from the [High quality TTS data for Bengali, OpenSLR 37](https://www.openslr.org/37/), by Google. CC BY-SA 4.0.

Citation for both: Kjartansson, O., Sarin, S., Pipatsrisawat, K., Jansche, M. and Ha, L. (2018). Crowd-Sourced Speech Corpora for Javanese, Sundanese, Sinhala, Nepali, and Bangladeshi Bengali. Proc. SLTU 2018, 52–55.

## Computer voices

- **Lines marked "Computer voice"** (`s0`–`s5`, their slowed `s` versions, and the single-word clips such as `bh.mp3`, `t.mp3`, `th.mp3`): generated with the Mycroft Mimic 3 Bengali voice `bn/multi_low`, which was trained on OpenSLR 37 and the [CMU Indic](http://festvox.org/cmu_indic/) recordings. The copy of the voice listed on Hugging Face is marked CC BY-SA 4.0.

## Code

`index.html`, `data.js` and `prosody.js` were written for this project.
