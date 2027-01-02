"""What is SPOKEN for a radio line (the on-screen text is never changed): car names said the way people say them, numbers as words,
urgency from the message, and a little real-radio styling (fillers, repeats, exclamations). Pure python, deterministic per line.
"""
import re
import zlib

_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
         "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_LETTER = {"a": "Ay", "b": "Bee", "c": "See", "d": "Dee", "e": "Ee", "f": "Eff", "g": "Gee", "h": "Aitch", "j": "Jay", "k": "Kay",
           "m": "Em", "n": "En", "p": "Pee", "q": "Queue", "r": "Are", "s": "Ess", "t": "Tee", "v": "Vee", "w": "Double you",
           "x": "Ex", "y": "Why", "z": "Zed"}


def num_words(n):
    n = int(n)
    if n < 0:
        return "minus " + num_words(-n)
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("-" + _ONES[n % 10] if n % 10 else "")
    if n < 1000:
        return _ONES[n // 100] + " hundred" + (" and " + num_words(n % 100) if n % 100 else "")
    if n < 1000000:
        return num_words(n // 1000) + " thousand" + (" " + num_words(n % 1000) if n % 1000 else "")
    return " ".join(_ONES[int(d)] for d in str(n))


def _decimal(a, b):
    return num_words(a) + " point " + " ".join(_ONES[int(d)] for d in b)


# ------------------------------------------------------------------ car names
def short_name(name):
    """'rookie4#1' -> 'Rookie'; 'v19#2' -> 'Vee nineteen'; 'WILL#1' -> 'Will'; 'MrWrecker_2#3' -> 'Mr'. -> (spoken, is_code)"""
    b = str(name or "").split("#")[0].strip()
    b = re.sub(r"[_\-.]+", " ", b)
    m = re.fullmatch(r"([A-Za-z]{1,2})\s?(\d{1,3})", b)
    if m:                                                    # mostly a code (v19, x7, f1): 'Vee nineteen'
        letters = m.group(1)
        said = _LETTER.get(letters.lower()) if len(letters) == 1 else " ".join(c.upper() for c in letters)
        return "%s %s" % (said or letters.upper(), num_words(int(m.group(2)))), True
    b = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", b)               # camelCase
    b = re.sub(r"(?<=[A-Za-z])\d+\b", "", b)                 # version digits glued to a word: rookie4 -> rookie
    words = [w for w in b.split() if w]
    if not words:
        return "Car", False
    w = words[0] if len(words[0]) > 2 or len(words) < 2 else words[0] + " " + words[1]
    return " ".join(x.capitalize() for x in w.split()), False


def car_number(name):
    m = re.search(r"#(\d+)\s*$", str(name or ""))
    return int(m.group(1)) if m else None


class Names:
    """Says car names. `roster` is every car name in play: two cars with the same short name become 'Crashy two'."""

    def __init__(self, roster=()):
        self.count = {}
        for n in set(roster or ()):
            s = short_name(n)[0]
            self.count[s] = self.count.get(s, 0) + 1

    def say(self, name):
        s, code = short_name(name)
        num = car_number(name)
        if self.count.get(s, 1) > 1 and num is not None:
            return "%s %s" % (s, ("number " if code else "") + num_words(num))
        return s


_NAME = re.compile(r"(?<![A-Za-z0-9_])[A-Za-z][A-Za-z0-9_\-]{0,30}#\d+")


def say_names(text, names):
    """Every 'name#N' in the text -> how it is spoken. (An unknown name still loses its '#N'.)"""
    return _NAME.sub(lambda m: names.say(m.group(0)), text)


# ------------------------------------------------------------------ numbers and abbreviations
_RULES = [
    (r"(\d+(?:\.\d+)?)\s?°\s?[CF]\b", lambda m: _degrees(m.group(1))),
    (r"\bL(\d+)\b", lambda m: "lap " + num_words(m.group(1))),
    (r"\bP\s?(\d+)\b", lambda m: "P " + num_words(m.group(1))),
    (r"(\+|-)?(\d+)\.(\d+)\s?s\b", lambda m: ("plus " if m.group(1) == "+" else "minus " if m.group(1) == "-" else "") + _decimal(m.group(2), m.group(3))),
    (r"(\d+)\.(\d+)", lambda m: _decimal(m.group(1), m.group(2))),
    (r"(\d+)", lambda m: num_words(m.group(1))),
    (r"\bDRS\b", lambda m: "D R S"),
    (r"\bERS\b", lambda m: "E R S"),
    (r"\binters\b", lambda m: "intermediates"),
    (r"&", lambda m: " and "),
]


def _degrees(v):
    n = int(float(v))
    w = num_words(n)
    if 100 <= n < 200:
        w = "a" + w[3:]                                      # "a hundred and five degrees"
    return w + " degrees"


def say_numbers(text):
    for pat, fn in _RULES:
        text = re.sub(pat, fn, text)
    return " ".join(text.split())


# ------------------------------------------------------------------ urgency and styling
HIGH = {"puncture", "wing_lost", "rear_lost", "contact", "stuck", "engine_pw", "wet_slick"}
CELEB = {"overtook", "fastest_dr", "finish_dr", "thanks", "p1", "podium", "q_pole", "q_pole_final", "q_pole_dr", "q_purple"}
BOXY = {"box", "box_now", "box_inter", "box_slick", "ack_box", "yellow", "sc", "blue_flag", "q_last", "q_deleted", "q_push", "q_dropped"}


def urgency(pr, kind, text):
    """0 calm .. 1 screaming. From the message priority, its kind and its punctuation."""
    u = {0: 0.2, 1: 0.4, 2: 0.8}.get(pr, 0.4)
    k = str(kind or "")
    if k in HIGH:
        u = max(u, 0.9)
    elif k in BOXY:
        u = max(u, 0.65)
    elif k in CELEB:
        u = max(u, 0.7)
    if k == "finish":
        u = 0.95 if re.search(r"\b(P ?1|won|win)\b", text) else 0.75 if re.search(r"\bP ?[23]\b", text) else 0.45
    if "!" in text:
        u += 0.15
    elif u < 0.5 and k not in HIGH:
        u = min(u, 0.35)
    return round(max(0.0, min(1.0, u)) * 4) / 4.0


_FILLERS = ["Yeah, ", "Uh, ", "Um, ", "Uhh, ", "Okay, ", "Er, ", "Right, ", "Yeah, uh, "]
_NOLOWER = {"I", "I'm", "I've", "I'll", "I'd", "D", "P", "E"}


def _lower_first(s):
    w = s.split(" ")[0].strip(",.!?")
    if not s or w in _NOLOWER or (len(w) > 1 and w[1:].isupper()) or any(c.isupper() for c in w[1:]):
        return s
    return s[0].lower() + s[1:]


def style(text, role, urg, seed, brit=False, name=""):
    """Real-radio phrasing. Never touches a '?': a question stays a question."""
    r = (zlib.crc32(("%s|%s" % (text, seed)).encode()) & 0xFFFF) / 65535.0
    s = text.strip()
    if role == "d":
        if urg >= 0.65:
            s = re.sub(r"\.(\s|$)", r"!\1", s)               # Kokoro and Chatterbox both push harder on '!'
        elif urg < 0.5 and r < 0.22 and "?" not in s and not re.match(r"(Yeah|Uh|Um|Okay|Er|Right|Copy|Understood)\b", s):
            s = _FILLERS[int(r * 1000) % len(_FILLERS)] + _lower_first(s)
        if s in ("Copy.", "Copy!") and r > 0.55:
            s = "Copy, copy."
        if brit and urg < 0.5 and 0.22 <= r < 0.28 and s.endswith(".") and "?" not in s:
            s = s[:-1] + ", mate."
    else:
        if urg >= 0.9:                                       # an engineer only raises his voice for the win and the worst calls
            s = re.sub(r"\.(\s|$)", r"!\1", s)
        elif urg < 0.5 and 0.3 < r < 0.42 and "?" not in s and not s.startswith(("Okay", "Copy")):
            s = "Okay, " + _lower_first(s)
        if name and r < 0.28:                                # the engineer says the driver's name now and then
            if s.endswith(("!", ".")) and r < 0.14:
                s = s[:-1] + ", %s%s" % (name, s[-1])
            else:
                s = "%s, %s" % (name, _lower_first(s))
    return s


def split_sentences(s):
    return [x for x in re.split(r"(?<=[.!?])\s+", s.strip()) if x]


WH = re.compile(r"^(?:\W*(?:yeah|uh+|um+|okay|er|right|and),?\s+)*(who|what|where|when|why|how|which)\b", re.I)


def kind_of_sentence(sent):
    """'q_wh', 'q_yn', 'excl' or 'stmt'."""
    t = sent.strip()
    if t.endswith("?"):
        return "q_wh" if WH.match(t) else "q_yn"
    return "excl" if t.endswith("!") else "stmt"


def syllables(text):
    n = 0
    for w in re.findall(r"[a-z']+", text.lower()):
        c = len(re.findall(r"[aeiouy]+", w))
        if w.endswith("e") and c > 1 and not w.endswith(("le", "ee")):
            c -= 1
        n += max(1, c)
    return n


_HES = re.compile(r"\b(uh+|um+|er)\b", re.I)
_STAMMER = {"i", "i'm", "i've", "he", "he's", "we", "we're", "it's", "it", "my", "the", "that's", "they", "you"}
_ASK = re.compile(r"^((?:is|are|do|did|can|have|has|what's|where's|how's|how)\s+\w+)\s+(.+\?)$", re.I)


def disfluent(text, role, urg, seed):
    """Real radio is not read from a script: now and then a driver stammers the start of a sentence under pressure ("I'm, I'm coming
    in"), restarts a question ("Is he, uh, is he catching me?") or hesitates at a comma ("front left, uh, front left"). Engineers only
    hesitate, rarely. At most one per line, picked by a hash of the line, so the same line always sounds the same. Punctuation kept."""
    s = text
    if _HES.search(s):
        return s                                             # already has a filler
    r = (zlib.crc32(("%s|%s|dis" % (text, seed)).encode()) & 0xFFFF) / 65535.0
    sents = split_sentences(s)
    if not sents:
        return s
    pick = sents[int(r * 997) % len(sents)]
    words = pick.split(" ")
    out = pick
    if role == "d":
        m = _ASK.match(pick)
        if m and r < 0.22 and urg < 0.85:
            out = "%s, uh, %s %s" % (m.group(1), m.group(1)[0].lower() + m.group(1)[1:], m.group(2))
        elif urg >= 0.55 and r < 0.30 and len(words) >= 3 and words[0].lower().strip(",!.") in _STAMMER and not pick.endswith("?"):
            w = words[0].rstrip(",")
            out = "%s, %s %s" % (w, w[0].lower() + w[1:] if w not in ("I", "I'm", "I've") else w, " ".join(words[1:]))
        elif 0.30 <= r < 0.50 and urg < 0.85 and len(words) >= 4 and ", " in pick:
            out = pick.replace(", ", ", uh, ", 1)
    elif 0.50 <= r < 0.60 and urg < 0.6 and len(words) >= 5 and ", " in pick:
        out = pick.replace(", ", ", uh, ", 1)
    return s.replace(pick, out, 1) if out != pick else s


def speakable(text, roster=(), role="d", urg=0.4, seed="", brit=False, own_name=None, kind=""):
    """The full pipeline: names, numbers, styling. -> spoken text (still with its punctuation)."""
    names = Names(roster)
    s = say_names(str(text), names)
    s = say_numbers(s)
    own = short_name(own_name)[0] if (own_name and role == "p") else ""
    return disfluent(style(s, role, urg, seed, brit=brit, name=own), role, urg, seed)
