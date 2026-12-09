"""Text for Milo's wake word data. All of it is written here or comes from public-domain Project Gutenberg books
(the NLTK "gutenberg" selection). Nothing here contains the name "Milo" except the positive phrases."""

import random
import re

# ---- positives -------------------------------------------------------------------------------------------------
# The name alone (the line ends at the name).
ALONE = ["Milo.", "Hey Milo.", "Hey, Milo!", "Milo?", "Okay Milo.", "Hi Milo.", "Hey Milo!", "Milo!", "Yo Milo.", "Milo, hey."]
# Clips that END at the name (a continuation is appended afterwards, so "Milo" sits at the start or middle).
PREFIX = [
    "Milo,", "Hey Milo,", "Okay Milo,", "So Milo,", "Wait, Milo,", "Can you help me Milo,", "I was asking Milo",
    "Thanks Milo.", "Thank you Milo.", "Alright Milo,", "Um, Milo,", "Hey so Milo,", "Actually Milo,", "Good morning Milo.",
    "Hold on Milo,", "Sorry Milo,", "Yeah Milo,", "Hey there Milo,", "Night Milo.", "Ask Milo",
]
# The test set uses its own wording, so the score is not on sentences the model was trained on.
TEST_FORMS = {
    "alone": ["Milo.", "Hey Milo."],
    "start": ["Milo,", "Hey Milo,"],
    "middle": ["So I told Milo", "Quick question Milo,"],
    "end": ["Thanks a lot Milo.", "See you later Milo."],
}

# More wording for the held-out measurement only (tools/wakeword/gen_piper_eval.py). None of it is in ALONE/PREFIX.
EVAL_FORMS = {
    "alone": ["Hello Milo.", "Um, hey Milo."],
    "start": ["Yo, Milo,", "Morning, Milo,"],
    "middle": ["I think Milo", "Let me just ask Milo", "Do you know, Milo,", "Well, I guess Milo"],
    "end": ["That's all for now, Milo.", "Good job, Milo."],
}

# ---- hard negatives ----------------------------------------------------------------------------------------------
# The Dec 4 2026 near misses (whisper heard these as the name), plus other sound-alikes.
DEC4 = ["my low", "mylo", "mi lo", "Camilo", "my lo mein", "myelo", "my low score was a 40", "a mi lo que me gusta es"]
SOUNDALIKE = [
    "My low point was last week.", "That's my low battery warning.", "Mellow music helps me study.", "Mila is coming over later.",
    "That was a big milestone.", "It weighs about a kilo.", "The grain silo is huge.", "My load is heavy this semester.",
    "Camilo sent me the notes.", "Hello, can you hear me?", "The halo effect is real.", "My lord, that was long.",
    "Give me the pillow.", "The willow tree outside.", "I left my yellow folder.", "Milan is in Italy.", "My, oh my.",
    "It's made of nylon.", "Smile, okay?", "My lo mein is cold.", "Myelo means spinal cord in medicine.", "Mi lo dijo ayer.",
    "Kylo Ren is in that movie.", "Hi Lola.", "Hey Lo, what's up?", "My lab is at noon.", "Mylar balloons.", "Hey mellow.",
    "My lowest grade was in chem.", "The Milton reading is due.", "I'm low on time.", "Hey my love.", "Hey, my low key favorite.",
    "Bye, Lo!", "Hey Milan.", "Hey Mia.", "Michael, hello.", "Mile marker ten.", "Hey hello.", "Lilo and Stitch.",
]
# Rhymes and near names, used in training only (the measurement keeps the lists above).
TRAIN_NEAR = [
    "Hey Arlo.", "Hey Marlo.", "Hey Kylo.", "Hey Philo.", "Hi Lo.", "Hey Shiloh.", "Hey Myla.", "Hey Miley.", "Hey Miles.",
    "Buy low, sell high.", "My local store is closed.", "My lonely heart.", "I like my logo.", "High low.", "Lie low for a while.",
    "My locker is jammed.", "Why, Lois?", "Hey Nilo.", "Try low heat.", "The pie is low on sugar.", "Hey Mila.", "Hey Mina.",
    "My oh my, hello.", "Smile, Lola.", "It's my load of laundry.", "Hey, my glow stick.", "Mellow yellow.", "Hey Bilo.",
    "Me? Low on cash.", "My elbow hurts.", "Hey my bro.", "Mightily so.", "Say my lines.", "Hey Nylo.", "A mile or so.",
]
# Spanish sound-alikes are spoken by Spanish voices.
SPANISH = ["a mi lo que me gusta es estudiar", "mi lo dijo ayer", "a mi lo que me gusta es la musica", "mi lobo", "mi loco amigo"]

# ---- ordinary speech, lectures, TV-like talk ----------------------------------------------------------------------
SUBJ = ["I", "We", "My roommate", "The professor", "She", "He", "They", "Our TA", "My lab partner", "Everyone"]
VERB = ["need to finish", "forgot about", "are working on", "talked about", "want to review", "should start", "can't find", "submitted", "printed", "lost"]
OBJ = ["the essay", "the problem set", "the chem lab", "the reading for Tuesday", "my notes", "the study guide", "the group project",
       "the discussion post", "the quiz", "the final paper", "the slides", "the syllabus", "chapter seven", "the homework"]
TAIL = ["before Friday.", "tonight.", "after class.", "this weekend.", "by midnight.", "at the library.", "with the group.", "again.",
        "for the exam.", "in the dining hall.", "right now.", "tomorrow morning."]
CHAT = [
    "Do you want to get food after this?", "I think the game starts at seven.", "Honestly that lecture went way too fast.",
    "Can you send me the link?", "Wait, which room is it in?", "I have no idea what she meant by that.", "Let's meet at the student center.",
    "My phone is about to die.", "Did you see the email from the dean?", "We should start the project early this time.",
    "I'm so tired, I stayed up until three.", "Is the parking garage full again?", "What did you get on number four?",
    "Turn the music down a little.", "That show was actually really good.", "Are you going home for break?",
    "The coffee here is terrible.", "Text me when you get there.", "I'll grab the notes from Sam.", "Okay, let's go.",
]
LECTURE = [
    "So today we're going to talk about {t}.", "If you look at the slide, you can see how {t} works.",
    "This will be on the exam, so make sure you understand {t}.", "Remember, {t} depends on the assumptions we made last week.",
    "Let's take a minute and think about why {t} matters.", "The key idea behind {t} is pretty simple.",
    "Your reading for Thursday covers {t} in more detail.", "Any questions about {t} before we move on?",
    "Okay, so one more example of {t}.", "A lot of students get confused about {t}, so let's go slowly.",
]
TOPIC = ["supply and demand", "the Krebs cycle", "photosynthesis", "the French Revolution", "linear regression", "plate tectonics",
         "the central limit theorem", "cognitive dissonance", "the Treaty of Versailles", "covalent bonds", "opportunity cost",
         "natural selection", "the bill of rights", "derivatives", "momentum", "the water cycle", "sonnets", "market failure",
         "cell division", "the scientific method", "igneous rocks", "neural networks", "probability", "the Cold War"]
TV = [
    "Coming up after the break, the forecast for the weekend.", "Tonight's game goes into overtime!", "And the winner is...",
    "Stay tuned for more after these messages.", "Breaking news from downtown this evening.", "He shoots, he scores!",
    "Previously on the show.", "Call now and get a second one free.", "Temperatures will drop below freezing overnight.",
    "Welcome back to the program.", "That's a touchdown for the home team!", "In other news, gas prices are up again.",
]

NAME_RX = re.compile(r"\b(milo|mylo|mylow|miloh)\b", re.I)


def gutenberg_sentences(folder, books, lo=5, hi=28):
    out = []
    for b in books:
        try:
            txt = open(f"{folder}/{b}", encoding="latin-1").read()
        except OSError:
            continue
        txt = re.sub(r"\[.*?\]", " ", txt)
        txt = re.sub(r"\s+", " ", txt)
        for s in re.split(r"(?<=[.!?])\s+", txt):
            s = s.strip().strip('"\'')
            n = len(s.split())
            if lo <= n <= hi and not NAME_RX.search(s) and re.search(r"[a-z]", s) and not re.search(r"[0-9_*]", s):
                out.append(s)
    return out


TRAIN_BOOKS = ["austen-emma.txt", "carroll-alice.txt", "chesterton-brown.txt", "bryant-stories.txt", "melville-moby_dick.txt",
               "edgeworth-parents.txt", "shakespeare-hamlet.txt"]
TEST_BOOKS = ["austen-persuasion.txt", "chesterton-thursday.txt", "burgess-busterbrown.txt", "whitman-leaves.txt",
              "chesterton-ball.txt", "austen-sense.txt"]


def everyday(rng: random.Random, n: int):
    out = []
    for _ in range(n):
        k = rng.random()
        if k < 0.35:
            out.append(f"{rng.choice(SUBJ)} {rng.choice(VERB)} {rng.choice(OBJ)} {rng.choice(TAIL)}")
        elif k < 0.6:
            out.append(rng.choice(CHAT))
        elif k < 0.9:
            out.append(rng.choice(LECTURE).format(t=rng.choice(TOPIC)))
        else:
            out.append(rng.choice(TV))
    return out


_TEST_LEADS = None


def lead_in(rng: random.Random, gut=None) -> str:
    """A few everyday words that END at the name ("Did you see, Milo", "the quiz Milo,"): the name after many
    different sounds, in the middle or at the end of a sentence. Never the wording the measurement uses."""
    global _TEST_LEADS
    if _TEST_LEADS is None:
        _TEST_LEADS = {re.sub(r"[^a-z ]", "", t.lower()).replace("milo", "").strip() for ts in list(TEST_FORMS.values()) + list(EVAL_FORMS.values()) for t in ts}
    while True:
        src = rng.choice(CHAT + [f"{rng.choice(SUBJ)} {rng.choice(VERB)} {rng.choice(OBJ)} {rng.choice(TAIL)}" for _ in range(3)] + ([rng.choice(gut)] if gut else []))
        words = [w for w in re.sub(r"[^A-Za-z' ]", " ", src).split() if w]
        n = rng.randint(1, 5)
        i = rng.randint(0, max(0, len(words) - n))
        lead = " ".join(words[i : i + n])
        if not lead or NAME_RX.search(lead) or lead.lower() in _TEST_LEADS:
            continue
        return f"{lead}{rng.choice(['', ',', ','])} Milo{rng.choice(['.', ',', '', '?', '!'])}"

