"""Team radio: what each car says to its pit and what the pit answers, made from the real sim state.

Radio(seed).observe(t, cars, ctx) runs about once a second of sim time (server.Sim.radio_tick builds the views).
`cars` is a list of plain dicts, best position first:
  id name owner pos laps wear tyre next age status et parts leak pit_req stops drs best penalty tl out s gap_ahead gap_behind
`ctx`: {rain, wet, forecast [{in_s, intensity}], sc, sc_ending, laps, length, lap_s, finish [car names in flag order]}

A message is {id, t, car, n (name), k (kind), d ("d" driver, "p" pit, "b" a bot's own line), x (text), pr (0 chatter, 1 normal,
2 urgent), lap}. Rules against spam: a car speaks at most every GAP[pr] seconds (urgent: 3 s), the same kind at most every
COOL[kind] seconds, and a pit answer to the driver is queued a few seconds later so it reads as a conversation.
Everything random comes from one seeded Random, fed the same views in the same order, so a replay says the same things.
"""
import itertools
import random
import re
from collections import deque

GAP = (14.0, 9.0, 3.0)                  # seconds between two messages of one car, by priority
COOL = {"drs": 120.0, "push": 90.0, "hold": 60.0, "behind": 70.0, "overtaken": 45.0, "overtook": 30.0, "engine_hot": 40.0,
        "tyres_going": 120.0, "tyres_gone": 60.0, "feels_ok": 600.0, "wet_slick": 60.0, "dry_inter": 90.0, "tl": 45.0,
        "rain_warn": 240.0, "penalty": 45.0, "fastest": 60.0, "stay_out": 30.0, "box": 25.0,
        "ask_gap": 90.0, "ask_tyres": 600.0, "manage": 240.0, "lift_coast": 90.0, "blue_flag": 40.0, "pit_traffic": 60.0,
        "undercut": 60.0, "cover": 60.0, "pb": 120.0, "lead": 180.0, "podium_run": 120.0, "rain_end": 240.0, "tl_warn": 60.0,
        "radio_check": 1e9, "engine_hot_p": 40.0,
        "q_outlap": 1e9, "q_push": 25.0, "q_slower": 20.0, "q_ask": 40.0, "q_purple": 20.0, "q_green": 20.0, "q_deleted": 30.0, "q_traffic": 40.0,
        "q_inlap": 40.0, "q_time": 15.0, "q_pole": 15.0, "q_left_none": 30.0, "q_left_out": 30.0, "q_left_safe": 30.0, "q_dropped": 30.0, "q_in": 30.0}
# a pit line the driver may answer: kind -> (answer kind, chance). Answers are the driver's own short "copy".
ACK = {"box": ("ack_box", 0.7), "box_now": ("ack_box", 0.7), "box_inter": ("ack_box", 0.7), "box_slick": ("ack_box", 0.7),
       "stay_out": ("ack_out", 0.6), "push": ("ack_push", 0.3), "push_out": ("ack_push", 0.35), "undercut": ("ack_push", 0.5),
       "behind": ("ack_cover", 0.3), "cover": ("ack_cover", 0.5), "blue_flag": ("ack_flag", 0.6), "lift_coast": ("ack_lift", 0.5),
       "engine_hot_p": ("ack_lift", 0.3), "manage": ("ack_manage", 0.6), "rain_warn": ("ack_rain", 0.4), "penalty": ("pen_dr", 0.7),
       "sc": ("sc_dr", 0.3), "good_stop": ("ack_pit", 0.2), "pb": ("ack_pit", 0.3), "lead": ("ack_pit", 0.3),
       "q_push": ("ack_push", 0.3), "q_traffic": ("ack_pit", 0.5), "q_last": ("ack_push", 0.6), "q_pole": ("q_pole_dr", 0.8),
       "q_pole_final": ("q_pole_dr", 0.9), "q_out": ("q_out_dr", 0.7), "q_notime": ("q_out_dr", 0.7), "q_through": ("ack_pit", 0.5),
       "q_left_none": ("ack_push", 0.5), "q_left_out": ("ack_push", 0.5), "q_cooldown": ("ack_pit", 0.4), "q_deleted": ("q_sorry", 0.6), "q_inlap": ("ack_pit", 0.3),
       "podium_run": ("ack_pit", 0.3), "rain_end": ("ack_pit", 0.3), "bias_wet": ("ack_pit", 0.5), "bias_brakes": ("ack_pit", 0.5)}
DRIVER_REPLIES = {"q_out_dr", "q_pole_dr", "q_sorry", "q_ask", "tl_dr", "pen_dr", "sc_dr", "fastest_dr", "thanks", "finish_dr"}     # answers that are the driver talking
DRIVER_GAP = 3.1                        # a driver never speaks twice within this, answers included
DEFAULT_COOL = 30.0
BOT_GAP, BOT_MAX = 8.0, 80
PIT_CHAT_MIN = 0.0

WING_L, WING_R = "front_wing_l", "front_wing_r"
WHEELS = ("front left", "front right", "rear left", "rear right")

T = {   # templates: {n} the driver, {p} position, {g} a gap in seconds, {x} anything else
    "tyres_going": ["Tyres are starting to go off.", "Rears are going, the grip is falling away.", "I'm losing a bit of grip on the tyres.",
                    "Tyres are getting worn, how long are we going?", "Getting a bit of graining on the fronts.",
                    "The rears are sliding a lot now.", "I'm struggling for rear grip.", "Tyres are dropping off, lap by lap.",
                    "Fronts are done, I've got understeer everywhere.", "Rear tyres are overheating, I'm sliding.",
                    "The deg is picking up.", "Yeah, the tyres are going away from me now."],
    "tyres_gone": ["Tyres are gone, box this lap?", "These tyres are finished, I need to box.", "I've got no tyres left, can we box?",
                   "Tyres are dead, what's the plan?", "I've got no grip at all, tyres are gone.", "Box, box? These are completely finished.",
                   "Tyres are falling off a cliff, we need to stop.", "I can't carry on like this, the tyres are done.",
                   "I'm just a passenger now, tyres are gone."],
    "puncture": ["Puncture, puncture! {x} tyre!", "I've got a puncture, {x} is going down!", "Something's wrong with the {x} tyre, it's flat!",
                 "I've got a puncture! {x}!", "Tyre, tyre, {x} tyre is going!", "I've lost the {x} tyre, it's flat!"],
    "wing_lost": ["I've lost the front wing!", "Front wing is gone, front wing is gone!", "Lost the nose, I've got no front wing!",
                  "Front wing's off! Front wing's off!", "The nose has come off, I've got no front end."],
    "wing_dmg": ["Front wing is damaged, I can feel it in the fast stuff.", "I think I've broken the front wing, understeer.",
                 "Front wing damage, the balance is off.", "I've damaged the front wing, there's a lot of understeer.",
                 "Something is wrong with the front wing, it's pushing wide.", "Front wing is bent, I can feel it in the corners."],
    "rear_lost": ["I've lost the rear wing, it's very loose!", "Rear wing is gone!", "Rear wing's off, the back end is snapping!",
                  "No rear wing, no rear wing! I can't hold it."],
    "rear_dmg": ["Rear wing's damaged, it's snappy at the back.", "I've hurt the rear wing, no stability.",
                 "The rear feels strange, I think the wing is damaged.", "Rear wing is damaged, I've got no stability in the fast corners."],
    "floor": ["I think the floor is damaged, I'm down on grip.", "Something's broken underneath, the car is bouncing.",
              "I've got a lot of porpoising now, I think the floor is damaged.", "Lost a bit of the floor, the car's all over the place."],
    "sidepod": ["Sidepod damage, I think the temps will go up.", "I've lost bodywork on the side.",
                "I've lost a piece of the sidepod, watch the temps.", "Bodywork's gone on the side, keep an eye on the cooling."],
    "engine_pw": ["Engine's losing power.", "I've got no power, something's wrong with the engine.", "Engine is misfiring, I'm down on power.",
                  "I'm losing power on the straights.", "Something's wrong with the engine, I've got no pull.",
                  "Power unit problem, I've got no punch out of the corners."],
    "gearbox": ["Gearbox problem, it's jumping out of gear.", "I've got a gearbox issue, shifts are rough.",
                "Gearbox is playing up, missing shifts.", "I can't find the gears properly, something's wrong."],
    "brakes": ["Brakes feel soft.", "The brakes are fading, I can't stop it.", "Brake pedal is long, something's wrong with the brakes.",
               "I've got a problem with the brakes, the pedal is going long.", "Brakes are not good, I can't brake late."],
    "steering": ["Steering feels wrong, it's pulling to one side.", "There's play in the steering.",
                 "The car won't turn, something's wrong with the steering.", "Steering is heavy, I think something's bent."],
    "susp": ["Something's broken in the suspension, the car's crashing over kerbs.", "I think I bent a wheel, it's vibrating a lot.",
             "There's a big vibration, I think it's the suspension.", "The car's pulling right, I think something is broken at the front."],
    "ers": ["I've lost the battery deploy.", "ERS is not working, no deploy.", "No battery, I've got no electrical deploy.",
            "Hybrid system problem, no deploy on the straights."],
    "engine_hot": ["Engine's running hot.", "Engine temps are going up, I'm cooking it.", "Water temp is high.",
                   "Engine temperatures are getting critical.", "The engine's overheating, how long can I carry on like this?",
                   "Temps are too high, I need to do something."],
    "hold": ["He's holding me up!", "I'm stuck behind him, he's too slow.", "I'm losing time behind this car.",
             "I'm in his dirty air, I can't get close.", "He's so slow in the corners, I can't get by.",
             "Come on, he's blocking me!", "I'm stuck, I can't pass him here.", "I'm much quicker than this guy, can we do something?"],
    "overtook": ["Got him!", "Yes, I'm past {x}.", "Nice, I'm through on {x}.", "Yes! Got {x}.", "That's done, he's behind me.",
                 "Through! Through on {x}.", "Got him, go go go.", "Great, I'm by."],
    "overtaken": ["{x} is past, I couldn't hold him.", "He got me into the corner, sorry.", "I've lost a place, no grip.",
                  "He's past, I've got no pace.", "I couldn't defend, he's got much more straight line speed.",
                  "{x} got me, I've got nothing left."],
    "contact": ["Contact, contact! Check the car.", "I've been hit, I've got damage!", "Ouch, that was a big one, is the car ok?",
                "He hit me! Check the damage.", "I've got contact on the rear, how's the car?", "Contact! Can you see anything on the data?"],
    "stuck": ["I'm stuck, I'm stuck! I can't move the car.", "That's it, I'm out.", "The car's dead, I'm sorry guys.",
              "No, no, no. I'm out of the race.", "The car won't move. I'm stopping here.", "I'm so sorry, that's the end."],
    "feels_ok": ["Car feels fine.", "Car's feeling good, balance is nice.", "All good here, the car is working well.",
                 "The car's feeling really good, nice balance.", "No problems, car's good.", "Yeah, I'm happy with the car right now."],
    "fine_after": ["Car feels good again.", "That's better, the car is back.", "Good stop, the car feels normal.",
                   "Yes, that's much better.", "Balance is back, thanks guys."],
    "rain": ["It's raining, it's raining!", "Spots of rain on the visor.", "I've got rain on turn one.", "It's starting to rain.",
             "I've got some drops on the visor.", "Rain, rain! It's getting slippery."],
    "wet_slick": ["It's very slippery, I need inters!", "No grip on slicks, we have to box for wets.", "I'm sliding everywhere, change tyres!",
                  "I can't stay on the track, we need inters.", "It's way too wet for these, I'm aquaplaning!",
                  "I need a different tyre now, this is undriveable."],
    "dry_inter": ["The track's drying, these inters are finished.", "I think slicks now, the inters are overheating.",
                  "There's a dry line, inters are dying.", "These inters are destroyed, the track is dry enough for slicks."],
    "bad_stop": ["That was a slow one.", "We lost a lot in the pit."],
    "thanks": ["Thanks guys, that was a great race.", "Great job, team, thank you.", "Copy. Thanks everybody.",
               "Thanks for the effort today, everyone.", "Good work, guys. We go again."],
    "finish_dr": ["Brilliant, thank you all!", "That's a wrap, great work.", "Ok, bringing it home.", "Yes! Thank you, what a team!",
                  "Fantastic, thanks guys, that was incredible!"],
    "sc_dr": ["Copy, safety car.", "Copy, safety car, safety car."],
    "tl_dr": ["Sorry, I went wide.", "I ran off the circuit, sorry.", "Yeah, I know, I ran wide.", "Copy, I'll stay inside the lines."],
    "pen_dr": ["Understood.", "Copy, I'll keep it clean.", "That's harsh, but copy."],
    "fastest_dr": ["Purple sector, purple sector!", "Car's flying, how's that lap?", "That felt good, was that quick?"],
    "ask_box": ["Can we box? I've got a problem.", "Can we come in? This isn't right."],
    "ask_gap": ["What's the gap behind?", "Where's {x}? How far back is he?", "Gap behind, please.", "How close is {x}?",
                "How's the gap to {x}?"],
    "ask_tyres": ["How are the tyres looking?", "What's the plan on tyres?", "How long are we going on these?"],
    "ack_box": ["Copy, box this lap.", "Copy, box, box.", "Understood, coming in.", "Copy, in this lap.", "Ok, box, I'm in."],
    "ack_out": ["Copy, stay out.", "Ok, staying out.", "Understood.", "Copy, I'll stay out."],
    "ack_pit": ["Copy.", "Understood.", "Ok.", "Copy that.", "Yeah, copy.", "Roger.", "Understood, thanks."],
    "ack_manage": ["Copy, managing.", "Understood, I'll look after them.", "Copy, I'll take it easy.", "Ok, easing off."],
    "ack_push": ["Copy, pushing.", "Understood, here we go.", "Ok, I'm on it.", "Copy, pushing now.", "Yeah, I'll go for it."],
    "ack_flag": ["Copy, blue flag.", "Understood, I'll let him through.", "Copy, letting him by."],
    "ack_lift": ["Copy, lift and coast.", "Ok, lifting.", "Copy, saving it.", "Understood, I'll lift into the corners."],
    "ack_rain": ["Copy, rain in {x}.", "Understood, keep me posted.", "Ok, I'll watch the sky.", "Copy, tell me when to box."],
    "ack_cover": ["Copy, I'll defend.", "Ok, covering him.", "Understood, I'll cover.", "Copy, he won't get by."],
    "radio_check_dr": ["Radio check.", "Radio check, can you hear me?", "Check, check. Radio check."],
    "pace_dr": ["That was a good lap, I think.", "I think that's all I've got.", "I can go a bit quicker if you need it."],
    # pit
    "box": ["Box, box, box.", "Box this lap, {x} tyres ready.", "Box, box. We have {x} tyres for you.", "Come in now, come in now. {x} tyres.",
            "Box, box, {x} tyres.", "Plan is to box this lap, {x} tyres. Confirm.", "Okay, we're going to box now, {x} tyres.",
            "Box this lap, box this lap, {x} tyres on the way.", "Okay, come in, come in. {x} tyres, confirm.",
            "We're boxing, we're boxing. {x} tyres."],
    "box_now": ["Box, box, box, we need to fix the car.", "Box this lap, we're checking the damage.", "Box now, box now, there's damage.",
                "Come in, come in, we need to look at the car.", "Okay, box this lap, we'll check everything in the garage.",
                "Box, box, box. Slow down, we're looking at it."],
    "stay_out": ["Copy, stay out.", "Copy, stay out, we'll talk next lap.", "Stay out, stay out, the window is not open yet.",
                 "Okay, stay out, we want one more lap.", "Stay out, stay out, we're looking at the gaps.",
                 "Stay out please, we're building the gap.", "Negative, negative, stay out for now.",
                 "Stay out, we need a bit more time, I'll call you."],
    "ack_dmg": ["Copy, we'll check the data.", "Copy, we'll see it on the telemetry.", "Understood, watch the gap behind.",
                "Copy, we're looking at it.", "Okay, stay with us, we're checking.", "Understood, we're having a look at the data now.",
                "Copy, let us know if it gets worse."],
    "ack_engine": ["Copy, lift and coast to bring the temps down.", "Engine temps high, lift and coast.", "Copy, short shift and lift to cool it.",
                   "Okay, engine mode low for a few laps, lift and coast.", "Copy, we need to bring the temps down, lift before the braking zones."],
    "engine_hot_p": ["Engine temps high, lift and coast.", "Watch the engine temp, lift and coast into the corners.",
                     "Engine temps are rising, we need to lift and coast.", "Okay, temps are high, switch to engine mode low.",
                     "Engine is getting hot, let's cool it down, lift and coast."],
    "push": ["Push now, gap to {x} is {g}.", "You're {g} behind {x}, push now.", "Gap is {g}, we need a push.",
             "{x} is {g} up the road, he's catchable.", "Okay, push now, {x} is {g} ahead.", "Gap to {x} is {g}, let's go, push.",
             "We're {g} behind {x}, you have the pace."],
    "push_out": ["Push now, push now. Gap ahead is {g}.", "Good stop, now push, {g} to the car ahead.", "Okay, push, push, gap is {g}.",
                 "Out lap, you're {g} behind the car ahead. Push."],
    "behind": ["{x} is {g} behind, defend.", "{x} is closing, gap is {g}.", "Gap behind is {g}, watch your mirrors.",
               "{x} is {g} behind you, he's on the move.", "{x} is right behind you, {g}. Defend.", "{x} is catching you, gap {g}."],
    "gap_info": ["Gap behind is {g}.", "{x} is {g} behind.", "He's {g} back, you're ok.", "{g} to {x}, you're fine.", "Gap is {g}, stay focused."],
    "good_stop": ["Good stop, {x} seconds.", "{x} seconds, that's a good one.", "Stop was {x}, go go go.", "Good stop, {x}. Clear, clear.",
                  "That was {x}, nice and clean."],
    "slow_stop": ["That was a slow one, {x} seconds. Sorry.", "{x} seconds, we had a problem there. Sorry about that.",
                  "Slow stop, {x}. We'll fix it."],
    "rain_warn": ["Rain in {x} laps.", "Rain expected in about {x} laps, be ready.", "We have rain coming in {x} laps.",
                  "Rain on the radar, {x} laps away.", "There's a rain band approaching, about {x} laps.",
                  "Radar shows rain in {x} laps, we'll keep you posted.", "Be aware, rain is coming, around {x} laps."],
    "rain_p": ["Rain is here, we're looking at inters.", "It's raining, track is getting wet, we're considering the stop.",
               "It's now raining, we're watching the grip.", "Rain has arrived, you tell us when you need the tyre."],
    "snow": ["It's snowing! I can't believe it, it's snowing.", "Snow on the visor.", "It's starting to snow.", "Snow, snow! It's really slippery."],
    "snow_slick": ["There's snow on the track, I have no grip on these.", "I can't get slicks to work on snow, box me.",
                   "It's like ice out here, I need different tyres.", "I'm sliding everywhere, it's all white."],
    "snow_warn": ["Snow in {x} laps.", "Snow expected in about {x} laps, be ready.", "It's cold up there, we have snow coming in {x} laps.",
                  "Radar shows snow in {x} laps, we'll keep you posted."],
    "snow_p": ["Snow is here, we're looking at inters.", "It's snowing, stay on the swept line.", "Snow has started, you tell us when you need the tyre."],
    "snow_end": ["Snow is easing, the line should clear.", "The snow's stopping, stay in the tracks and it will come back.", "Radar is clearing, that should be the last of the snow."],
    "rain_end": ["Rain is easing, the track should dry out.", "The rain's stopping, we're looking at slicks soon.",
                 "Radar is clearing, rain should be done."],
    "bias_wet": ["It's wet now, brake bias forward.", "Okay, brake bias forward two clicks, it's raining.", "Rain, so bias forward, be careful on entry."],
    "bias_brakes": ["Brake bias forward, we'll try to save the rears.", "Okay, move the brake bias forward a bit.", "Brake bias to the front, careful on entry."],
    "box_inter": ["Box, box, we're going to inters.", "Box this lap for inters.", "Okay, box, box for inters.",
                  "Box now, inters are ready."],
    "box_slick": ["Box, box, slicks are the tyre now.", "Box this lap, the track is drying, slicks.", "Box this lap for slicks, the line is dry."],
    "yellow": ["Yellow flag, sector {x}.", "Yellow, yellow in sector {x}. Careful.", "Incident in sector {x}, yellow flag.",
               "Yellow flag, sector {x}, car stopped on track.", "Careful, yellow flag in sector {x}.", "Yellow, yellow, sector {x}. Lift."],
    "sc": ["Safety car, safety car. Stay behind, keep the delta.", "Safety car deployed, slow down, no overtaking.",
           "Safety car, safety car. Delta positive, keep it positive.", "We have a safety car. Slow down and hold position.",
           "Safety car, safety car, stay in position."],
    "sc_end": ["Safety car in this lap, get ready.", "Safety car is coming in, be ready for the restart.", "Safety car in this lap, restart is coming, stay alert.",
               "Safety car in, safety car in. Get the tyres and brakes ready."],
    "green": ["Green flag, green flag! Go go go.", "We're racing again, green flag.", "Green, green. Go!", "We're green, we're green. Push."],
    "drs": ["DRS enabled.", "DRS is open.", "DRS available.", "DRS now, DRS.", "You have DRS."],
    "fastest_p": ["That's the fastest lap of the race.", "Purple lap! Fastest lap so far.", "That's a fastest lap, nice one.",
                  "Fastest lap, great stuff. Keep it up."],
    "pb": ["Good lap, that's a personal best.", "Nice, that was your quickest lap so far.", "Good lap, personal best."],
    "penalty": ["{x} second penalty. Keep it clean.", "We've got a penalty, {x} seconds. We'll serve it.",
                "Okay, you've been given a {x} second penalty. Stay calm.", "Bad news, {x} seconds added."],
    "tl": ["Track limits, careful with the white line.", "Watch your track limits, you'll get a penalty.", "Track limits, stay inside the line.",
           "That was a track limit, watch it.", "Careful, you're running wide, track limits."],
    "tl_warn": ["Last warning for track limits, be careful.", "That's {x} track limit warnings, any more and it's a penalty.",
                "Track limits again, you're on thin ice."],
    "good_move": ["P{p}, good job.", "Nice move, you're P{p}.", "Good overtake, P{p} now.", "Good job, that's P{p}.", "Great move, P{p}.",
                  "P{p}, well done, keep pushing."],
    "position": ["P{p}, {x} ahead, gap is {g}."],
    "lead": ["You're leading, gap to P2 is {g}.", "P1, gap to P2 is {g}. Keep it clean.", "You're P1, {g} to the car behind."],
    "podium_run": ["P{p}, a podium position, keep it going.", "You're P{p} now, good job, stay focused.", "P{p}, good work, keep it going."],
    "p1": ["P1, P1! Incredible, that's the win!", "We won! P1! Fantastic job!", "That's the win! Incredible, incredible drive!"],
    "podium": ["P{p}! Podium, great job!", "P{p}, that's a podium, well done.", "That's P{p}, podium, great job today."],
    "points": ["P{p}, good points, well done.", "P{p}, good work today.", "P{p}, solid result, well done."],
    "tail": ["P{p}, bring it home.", "P{p}, tough one, we go again.", "P{p}, cool down lap, thanks for the effort.", "P{p}, we'll learn from this one."],
    "retire": ["Stop the car, stop the car, we'll recover it.", "Stay in the car, the marshals are coming.", "Okay, leave the car, the marshals are there."],
    "reply_ok": ["Copy.", "Understood."],
    "manage": ["Okay, nobody close, manage the tyres.", "Gap is fine in both directions, look after the tyres.",
               "Okay, we're managing, tyres first.", "You're in a window, let's look after the {x}s."],
    "lift_coast": ["Battery is low, lift and coast into the corners.", "Lift and coast, we need to save energy.", "Okay, harvest more, lift early into turn one.",
                   "We need to recharge the battery, lift and coast."],
    "blue_flag": ["Blue flag, {x} is coming through.", "Blue flags, let {x} by.", "Okay, {x} is lapping you, blue flag.", "Let {x} through, blue flag, blue flag."],
    "pit_traffic": ["Pit lane is busy, {x} is in the box ahead of you.", "{x} is in the pit lane, watch out.", "Traffic in the pit lane, {x} is leaving the box, careful."],
    "undercut": ["{x} has boxed, push now, push now.", "{x} is in the pit, we need to respond, push.", "{x} has pitted, we're watching the undercut."],
    "cover": ["{x} behind has boxed, we might need to cover him.", "{x} has stopped, he'll try the undercut. Box?"],
    "radio_check": ["Radio check, how do you read?", "Radio check, loud and clear?", "Radio check."],
    "radio_check_p": ["Loud and clear.", "Loud and clear, good luck.", "Copy, all good here."],
    "tyre_ok": ["Tyres are holding on, stay on this pace.", "Looking good on the tyres, keep the rhythm."],
    # qualifying
    "q_outlap": ["Out lap, bring the tyres in gently.", "Out lap. Build the temperature, we'll tell you when.", "Okay, out lap, look after the tyres and the brakes.",
                 "Out lap now, track is clear, take your time."],
    "q_push": ["Tyres are in the window, push now.", "You're in the window, push, push.", "Tyres are good, this is the lap, go.", "Okay, push now, push now.",
               "Good temperature, you can push."],
    "q_pole": ["P1! That's provisional pole, brilliant!", "P1, provisional pole, great lap!", "That's the top time, P1, well done."],
    "q_time": ["P{p}, {x} off pole.", "That's P{p}, {x} down on pole.", "P{p}, {x} from the front.", "Good lap, P{p}, {x} off pole."],
    "q_slower": ["That one was slower, still P{p}.", "A bit slower, you stay P{p}.", "Down on your best, P{p} still."],
    "q_ask": ["Where am I?", "How's the gap to pole?", "What was that lap? Where are we?", "Any time? Where did that put me?"],
    "q_purple": ["Purple sector {x}!", "Purple in sector {x}, keep it going.", "Sector {x} is purple, great."],
    "q_green": ["Green in sector {x}, you're up.", "Sector {x}, green, good.", "Up on your best in sector {x}."],
    "q_deleted": ["Lap deleted, track limits. Cool the tyres.", "That's a deleted lap, track limits. We go again.",
                  "Track limits, they'll delete that one. Build a new lap."],
    "q_traffic": ["Car ahead on a slow lap, give yourself a gap.", "{x} is on a slow lap ahead, give yourself some room.",
                  "Traffic ahead, back off a bit, give yourself a gap."],
    "q_inlap": ["Good, in lap. Cool the brakes.", "Okay, in lap, box box.", "Box this lap, new tyres on the way."],
    "q_cooldown": ["Chequered flag. Cool-down lap, bring it in.", "That's the end of the session. Cool-down lap, thanks."],
    "q_last": ["Chequered flag. This is your last lap, make it count.", "Chequered flag, last lap, last lap. Make it count.",
               "That's the flag, one more lap, everything on it."],
    "q_cheq_box": ["Chequered flag, qualifying is over. Stay in the garage.", "That's the end, the session is over, well done."],
    "q_left_none": ["{x} left and no time on the board. You need a lap now.", "No time yet, {x} to go, we have to get a lap in."],
    "q_left_out": ["{x} left, you're P{p}, outside the cut, you need to improve.", "P{p}, {x} left, we're out at the moment, need a better lap."],
    "q_left_safe": ["{x} left, you're P{p}, in at the moment but it's close.", "P{p} for now, {x} to go. Keep it clean."],
    "q_dropped": ["You've been knocked down to P{p}, outside the cut. We need another lap.", "P{p}, we're out of the top {n} now, you need to improve."],
    "q_in": ["You're back in, P{p}.", "Good, that puts us through, P{p}."],
    "q_through": ["You're through, P{p}. Good job.", "P{p}, we're through to the race, well done."],
    "q_out": ["P{p}, that's it, we missed the cut. We go again.", "We're P{p}, not enough. Sorry, we're out.", "P{p}. That's the end of qualifying for us."],
    "q_notime": ["No time set, we're at the back. Sorry."],
    "q_pole_final": ["Pole position! That's pole, incredible job!", "P1! It's pole, it's pole! Fantastic!"],
    "q_sorry": ["Sorry guys, I ran wide.", "Yeah, I know, I went over the white line, sorry.", "Ah, I got it wrong in that last corner, sorry."],
    "q_out_dr": ["Okay, copy. Sorry guys, I gave it everything.", "Understood. I'll make it up in the race."],
    "q_pole_dr": ["Yes! Come on! Thank you, guys!", "Brilliant, thank you! What a car!"],
}


def _fmt(s, **kw):
    try:
        return s.format(**kw)
    except (KeyError, IndexError):
        return s


def clean(text, cap=BOT_MAX):
    """A bot's own radio line: plain text only, no control characters or markup, at most `cap` characters."""
    if not isinstance(text, str):
        return ""
    text = re.sub(r"<[^>]*>?", "", text)                       # tags (and a half-open one at the end)
    text = re.sub(r"[\x00-\x1f\x7f-\x9f​-‏‪-‮⁦-⁩]", " ", text)
    text = text.replace("<", "").replace(">", "").replace("&", " and ").replace('"', "'").replace("`", "'")
    text = " ".join(text.split())
    return text[:cap].rstrip()

SNOW_LINES = {"rain": "snow", "rain_p": "snow_p", "rain_warn": "snow_warn", "rain_end": "snow_end", "wet_slick": "snow_slick"}


class Radio:
    def __init__(self, seed=0, sink=None, next_id=None, keep=240):
        self.rng = random.Random(seed)
        self.sink = sink                                       # called with every new message (the server records it)
        self._ids = next_id or itertools.count(1).__next__
        self.msgs = deque(maxlen=keep)
        self.cars = {}
        self.pending = []                                      # (due t, car id, kind, text, pr): the pit's answers
        self.last_order = {}
        self.sc_prev = (False, False)
        self.fastest = None
        self.rain_warned = False
        self.rain_on = False
        self.snow = False       # a cold weekend: what the lines call rain is snow
        self.last_pick = {}
        self.finished = set()
        self.wrecks = set()
        self._new = []
        self.t = 0.0

    # ------------------------------------------------------------------ plumbing
    def st(self, cid):
        s = self.cars.get(cid)
        if s is None:
            s = self.cars[cid] = {"last": -1e9, "kinds": {}, "seen": set(), "hold_t": 0.0, "behind_t": 0.0, "parts_sum": 0.0,
                                  "boxed_t": None, "stops": 0, "pit_req": False, "inbox": deque(maxlen=3), "pen": 0.0, "tl": 0,
                                  "bot_last": -1e9, "ok_done": False, "wear_lvl": 0, "drs": False, "exit_t": None, "pit_flag": "",
                                  "dlast": -1e9, "near_t": 0.0, "free_t": 0.0, "tyre_asked": False, "pb": None, "greeted": False,
                                  "ga": None, "gb": None, "status": None, "pos": None}
        return s

    def say(self, t, c, d, kind, text, pr, lap=None):
        """Record one message, if this car may speak now."""
        s = self.st(c["id"])
        if t - s["last"] < GAP[pr] or t - s["kinds"].get(kind, -1e9) < COOL.get(kind, DEFAULT_COOL):
            return None
        return self.force(t, c, d, kind, text, pr, lap)

    def force(self, t, c, d, kind, text, pr, lap=None):
        s = self.st(c["id"])
        s["last"], s["kinds"][kind] = t, t
        if d == "d":
            s["dlast"] = t
        m = {"id": self._ids(), "t": round(t, 1), "car": c["id"], "n": c["name"], "k": kind, "d": d, "x": text, "pr": pr}
        if lap:
            m["lap"] = lap
        self.msgs.append(m)
        self._new.append(m)
        if self.sink:
            self.sink(m)
        if d == "p":
            s["inbox"].append({"id": m["id"], "t": m["t"], "kind": kind, "text": text})
        return m

    def pick(self, key, **kw):
        """A phrasing of `key`, never the same one twice in a row."""
        if self.snow and key in SNOW_LINES:
            key = SNOW_LINES[key]
        opts = T[key]
        i = self.rng.randrange(len(opts))
        if len(opts) > 1 and i == self.last_pick.get(key):
            i = (i + 1 + self.rng.randrange(len(opts) - 1)) % len(opts)
        self.last_pick[key] = i
        return _fmt(opts[i], **kw)

    def reply(self, t, c, kind, text, delay=None, pr=1, d=None):
        if d is None:
            d = "d" if kind in DRIVER_REPLIES else "p"
        self.pending.append((t + (delay if delay is not None else self.rng.uniform(2.5, 5.0)), c["id"], kind, text, pr, d))

    def maybe_ack(self, t, c, d, kind):
        """The driver's short 'copy' to a pit line (some of the time)."""
        if d != "p" or kind not in ACK:
            return
        ak, chance = ACK[kind]
        if self.rng.random() < chance:
            self.reply(t, c, ak, self.pick(ak), delay=self.rng.uniform(1.5, 3.5), pr=0, d="d")

    def inbox(self, cid):
        """The pit messages a bot may read: the last three, newest last."""
        s = self.cars.get(cid)
        return list(s["inbox"]) if s else []

    def bot_say(self, t, car_id, name, text, lap=None):
        """A bot's own line. Rate limited per car and length capped; returns the message or None."""
        text = clean(text)
        if not text:
            return None
        s = self.st(car_id)
        if t - s["bot_last"] < BOT_GAP:
            return None
        s["bot_last"] = t
        m = {"id": self._ids(), "t": round(t, 1), "car": car_id, "n": name, "k": "bot", "d": "b", "x": text, "pr": 1}
        if lap:
            m["lap"] = lap
        self.msgs.append(m)
        self._new.append(m)
        if self.sink:
            self.sink(m)
        return m

    def recent(self, n=40):
        return list(self.msgs)[-n:]

    # ------------------------------------------------------------------ qualifying
    def _flush(self, t, by_id):
        """The queued answers that are due (shared by the race and the qualifying generators)."""
        due = [p for p in self.pending if p[0] <= t]
        self.pending = [p for p in self.pending if p[0] > t]
        for _, cid, kind, text, pr, d in due:
            c = by_id.get(cid)
            if c is None or c["status"] == "retired":
                continue
            if d == "d" and t - self.st(cid)["dlast"] < DRIVER_GAP:
                continue
            st, was = self.st(cid), self.st(cid)["last"]
            self.force(t, c, d, kind, text, pr, None)
            if d == "d" and pr == 0:
                st["last"] = was
            self.maybe_ack(t, c, d, kind)

    @staticmethod
    def gap_words(g):
        if g < 0.05:
            return "a couple of hundredths"
        if g < 1.0:
            n = max(1, int(round(g * 10)))
            return "a tenth" if n == 1 else "%d tenths" % n
        return "%.1f seconds" % g

    def observe_quali(self, t, cars, ctx):
        """Qualifying radio. cars: id, name, pos, status, laps, flying, best, last, bad, s, speed, sec_now, sec_last.
        ctx: time_left, chequered, final, pole_t, cut, length, count (timed cars)."""
        self.t = t
        self._new = []
        by_id = {c["id"]: c for c in cars}
        self._flush(t, by_id)
        L = ctx.get("length") or 1.0
        cut = ctx.get("cut") or 0
        left = ctx.get("time_left")
        cheq, final = bool(ctx.get("chequered")), bool(ctx.get("final"))
        pole_t = ctx.get("pole_t")
        sb = self.__dict__.setdefault("sec_best", [None, None, None])
        for c in sorted(cars, key=lambda c: c["pos"]):
            cid = c["id"]
            s = self.st(cid)
            q = s.setdefault("q", {"laps": c["laps"], "status": c["status"], "flying": False, "bad": False, "pos": c["pos"], "best": c["best"],
                                   "nsec": 0, "secb": [None, None, None], "left": set(), "cheq": False, "done": False, "out": False})
            if c["status"] == "retired":
                continue
            out_now = c["status"] in ("track", "pit_out")
            # out lap
            if out_now and not q["out"]:
                q["out"] = True
                self.say(t, c, "p", "q_outlap", self.pick("q_outlap"), 0)
            if c["status"] == "boxed":
                q["out"] = False if q["status"] == "boxed" else q["out"]
            # in lap
            if c["status"] == "pit_in" and q["status"] != "pit_in" and not final:
                self.say(t, c, "p", "q_inlap", self.pick("q_inlap"), 1)
            # a flying lap begins
            if c["flying"] and not q["flying"]:
                q["nsec"] = 0
                if not cheq:
                    self.say(t, c, "p", "q_push", self.pick("q_push"), 1)
            # sectors
            for i in range(q["nsec"], len(c.get("sec_now") or ())):
                v = c["sec_now"][i] - (c["sec_now"][i - 1] if i else 0.0)
                if c["flying"]:
                    purple = sb[i] is not None and v < sb[i] - 1e-6
                    green = not purple and q["secb"][i] is not None and v < q["secb"][i] - 1e-6
                    if purple:
                        self.say(t, c, "p", "q_purple", self.pick("q_purple", x=i + 1), 1)
                    elif green:
                        self.say(t, c, "p", "q_green", self.pick("q_green", x=i + 1), 0)
                    if sb[i] is None or v < sb[i]:
                        sb[i] = v
                    if q["secb"][i] is None or v < q["secb"][i]:
                        q["secb"][i] = v
            q["nsec"] = len(c.get("sec_now") or ())
            # a lap deleted for track limits
            if c["bad"]:
                q["badlap"] = True
            if c["bad"] and not q["bad"]:
                m = self.say(t, c, "p", "q_deleted", self.pick("q_deleted"), 2)
                if m:
                    self.maybe_ack(t, c, "p", "q_deleted")
            q["bad"] = bool(c["bad"])
            # a timed lap has just finished
            if c["laps"] > q["laps"] and q["flying"] and q.pop("badlap", False):
                pass                                           # the lap was deleted: already told
            elif c["laps"] > q["laps"] and q["flying"] and c["best"] is not None and not c["bad"]:
                sl = c.get("sec_last")
                if sl and (sb[2] is None or sl[2] < sb[2]):
                    sb[2] = sl[2]
                improved = q["best"] is None or c["best"] < q["best"] - 1e-6
                if c["pos"] == 1 and improved:
                    self.say(t, c, "p", "q_pole", self.pick("q_pole"), 2)
                elif pole_t is not None:
                    gap = max(0.0, c["best"] - pole_t)
                    if improved:
                        text = self.pick("q_time", p=c["pos"], x=self.gap_words(gap))
                        if self.rng.random() < 0.3 and t - s["kinds"].get("q_ask", -1e9) > COOL["q_ask"]:
                            s["kinds"]["q_ask"] = t           # the driver asks first, the engineer answers
                            self.force(t, c, "d", "q_ask", self.pick("q_ask"), 1)
                            self.reply(t, c, "q_time", text, delay=self.rng.uniform(1.5, 2.5), pr=1, d="p")
                        else:
                            self.say(t, c, "p", "q_time", text, 1)
                    else:
                        self.say(t, c, "p", "q_slower", self.pick("q_slower", p=c["pos"]), 0)
            # knocked out of / into the cut by somebody else's lap
            if cut and c["best"] is not None and q["pos"] != c["pos"] and not final:
                if q["pos"] <= cut < c["pos"]:
                    self.say(t, c, "p", "q_dropped", self.pick("q_dropped", p=c["pos"], n=cut), 1)
                elif c["pos"] <= cut < q["pos"] and ctx.get("count", 0) > cut:
                    self.say(t, c, "p", "q_in", self.pick("q_in", p=c["pos"]), 1)
            # traffic ahead of a flying lap
            if c["flying"] and out_now and L > 1:
                for o in cars:
                    if o["id"] == cid or o["status"] not in ("track", "pit_out") or o["flying"]:
                        continue
                    d = (o["s"] - c["s"]) % L
                    if 20.0 < d < 250.0 and o["speed"] < c["speed"] * 0.8:
                        self.say(t, c, "p", "q_traffic", self.pick("q_traffic", x=o["name"]), 1)
                        break
            # time warnings
            if left is not None and not cheq and out_now:
                for th in (300, 120, 60):
                    if left <= th and th not in q["left"]:
                        q["left"].add(th)
                        if c["best"] is None:
                            k = "q_left_none"
                        elif cut and c["pos"] > cut:
                            k = "q_left_out"
                        elif cut and c["pos"] > cut - 2:
                            k = "q_left_safe"
                        else:
                            break
                        mins = "%d minutes" % (th // 60) if th >= 120 else "One minute"
                        txt = self.pick(k, p=c["pos"], x=mins)
                        self.say(t, c, "p", k, txt, 1)
                        break
            # the flag
            if cheq and not q["cheq"] and out_now:
                q["cheq"] = True
                if c["flying"]:
                    self.say(t, c, "p", "q_last", self.pick("q_last"), 2)
                else:
                    self.say(t, c, "p", "q_cooldown", self.pick("q_cooldown"), 1)
            # the final result
            if final and not q["done"]:
                q["done"] = True
                if c["best"] is None:
                    k, txt = "q_notime", self.pick("q_notime")
                elif c["pos"] == 1:
                    k, txt = "q_pole_final", self.pick("q_pole_final")
                elif cut and c["pos"] > cut:
                    k, txt = "q_out", self.pick("q_out", p=c["pos"])
                else:
                    k, txt = "q_through", self.pick("q_through", p=c["pos"])
                m = self.force(t, c, "p", k, txt, 2)
                self.maybe_ack(t, c, "p", k)
            q["laps"], q["status"], q["flying"], q["pos"], q["best"] = c["laps"], c["status"], bool(c["flying"]), c["pos"], c["best"]
        return list(self._new)

    # ------------------------------------------------------------------ the generator
    def observe(self, t, cars, ctx):
        self.t = t
        self._new = []
        lap_of = {}
        order = {c["id"]: c["pos"] for c in cars}
        ranked = sorted(cars, key=lambda c: c["pos"])
        lead_laps = max((c["laps"] for c in cars), default=0)
        by_id = {c["id"]: c for c in cars}
        laps_total = ctx.get("laps")
        prev_status = {cid: st["status"] for cid, st in self.cars.items()}
        L = ctx.get("length") or 1.0

        # queued pit answers that are due
        due = [p for p in self.pending if p[0] <= t]
        self.pending = [p for p in self.pending if p[0] > t]
        for _, cid, kind, text, pr, d in due:
            c = by_id.get(cid)
            if c is None or c["status"] == "retired":
                continue
            if d == "d" and t - self.st(cid)["dlast"] < DRIVER_GAP:
                continue                                       # he has just spoken: the answer is dropped, not stacked
            st, was = self.st(cid), self.st(cid)["last"]
            self.force(t, c, d, kind, text, pr, lap_of.get(cid))
            if d == "d" and pr == 0:
                st["last"] = was                               # a quick "copy" does not hold up what the pit has to say next
            self.maybe_ack(t, c, d, kind)

        # field-wide: safety car and flags, weather
        sc, ending = bool(ctx.get("sc")), bool(ctx.get("sc_ending"))
        psc, pend = self.sc_prev
        if sc and not psc:
            for c in ranked:
                if c["status"] == "track":
                    self.say(t, c, "p", "sc", self.pick("sc"), 2)
        elif sc and ending and not pend:
            for c in ranked:
                if c["status"] == "track":
                    self.say(t, c, "p", "sc_end", self.pick("sc_end"), 1)
        elif psc and not sc:
            for c in ranked:
                if c["status"] == "track":
                    self.say(t, c, "p", "green", self.pick("green"), 1)
        self.sc_prev = (sc, ending)

        rain, wet = ctx.get("rain", 0.0) or 0.0, ctx.get("wet", 0.0) or 0.0
        self.snow = bool(ctx.get("snow"))
        lap_s = max(30.0, ctx.get("lap_s") or 90.0)
        fc = next((f for f in ctx.get("forecast") or () if f.get("intensity", 0) >= 0.3), None)
        if fc is None and rain < 0.1:
            self.rain_warned = False
        warn = fc is not None and rain < 0.15 and 0 < fc["in_s"] <= 360 and not self.rain_warned
        if warn:
            self.rain_warned = True
        rain_start = rain >= 0.2 and not self.rain_on
        rain_stop = rain < 0.08 and self.rain_on
        if rain < 0.08:
            self.rain_on = False
        elif rain_start:
            self.rain_on = True

        for c in ranked:
            s = self.st(c["id"])
            lap = min(c["laps"] + 1, laps_total) if laps_total else c["laps"] + 1
            lap_of[c["id"]] = lap
            if c["status"] == "retired":
                continue
            cand = []                                          # (priority, side, kind, text, reply)
            parts = c.get("parts") or {}
            total = sum(parts.values())
            on_track = c["status"] == "track"
            racing = on_track and c["name"] not in self.finished

            # --- damage: one message when a condition appears, again only after it was repaired
            now = set()
            leak = c.get("leak") or ()
            for i, k in enumerate(("tyre_fl", "tyre_fr", "tyre_rl", "tyre_rr")):
                if parts.get(k, 0) > 0.08 or (i < len(leak) and leak[i] > 0):
                    now.add("punct%d" % i)
            fw = max(parts.get(WING_L, 0), parts.get(WING_R, 0))
            if fw >= 1.0:
                now.add("wing_lost")
            elif fw >= 0.3:
                now.add("wing_dmg")
            rw = parts.get("rear_wing", 0)
            if rw >= 1.0:
                now.add("rear_lost")
            elif rw >= 0.3:
                now.add("rear_dmg")
            for flag, keys, lim in (("floor", ("floor",), 0.35), ("sidepod", ("sidepod_l", "sidepod_r"), 0.5),
                                    ("engine_pw", ("engine",), 0.3), ("gearbox", ("gearbox",), 0.35), ("brakes", ("brakes",), 0.3),
                                    ("steering", ("steering",), 0.3), ("susp", ("susp_fl", "susp_fr", "susp_rl", "susp_rr"), 0.4),
                                    ("ers", ("ers",), 0.5)):
                if max(parts.get(k, 0) for k in keys) >= lim:
                    now.add(flag)
            new = now - s["seen"]
            repaired = total + 0.2 < s["parts_sum"] and not now
            if on_track or c["status"] in ("pit_in", "boxed", "pit_out"):
                for f in sorted(new):
                    if f.startswith("punct"):
                        i = int(f[5:])
                        cand.append((2, "d", "puncture", self.pick("puncture", x=WHEELS[i]),
                                     ("box_now", self.pick("box_now"))))
                    elif f in ("wing_lost", "rear_lost"):
                        cand.append((2, "d", f, self.pick(f), ("box_now", self.pick("box_now"))))
                    elif f == "engine_pw":
                        cand.append((1, "d", f, self.pick(f), ("ack_engine", self.pick("ack_engine"))))
                    elif f == "brakes":
                        cand.append((1, "d", f, self.pick(f), ("bias_brakes", self.pick("bias_brakes"))))
                    elif f in T:
                        cand.append((1, "d", f, self.pick(f), ("ack_dmg", self.pick("ack_dmg"))))
            s["seen"] = (s["seen"] | now) - {f for f in s["seen"] if f not in now}
            gained = total - s["parts_sum"]
            if on_track and gained >= 0.15 and not new:
                cand.append((2, "d", "contact", self.pick("contact"), ("ack_dmg", self.pick("ack_dmg"))))
            if repaired:
                cand.append((0, "d", "fine_after", self.pick("fine_after"), None))
            s["parts_sum"] = total

            # --- tyres
            wear = c.get("wear", 0.0) or 0.0
            if racing and not c.get("pit_req"):
                if wear >= 0.75:
                    stay = wear < 0.85 and not (ctx.get("laps") and lead_laps + 2 >= ctx["laps"])
                    cand.append((1, "d", "tyres_gone", self.pick("tyres_gone"),
                                 ("stay_out", self.pick("stay_out")) if stay else ("box", self.pick("box", x=c.get("next", "new")))))
                elif wear >= 0.55:
                    cand.append((0, "d", "tyres_going", self.pick("tyres_going"), None))
            if wear < 0.2:
                s["tyre_asked"] = False
            elif racing and not c.get("pit_req") and 0.42 <= wear < 0.55 and c["laps"] >= 3 and not s["tyre_asked"]:
                s["tyre_asked"] = True
                cand.append((0, "d", "ask_tyres", self.pick("ask_tyres"), ("tyre_ok", self.pick("tyre_ok"))))
            ga0, gb0 = c.get("gap_ahead"), c.get("gap_behind")
            s["free_t"] = s["free_t"] + 1.0 if ga0 is not None and gb0 is not None and ga0 > 3.5 and gb0 > 3.5 else 0.0
            if racing and not sc and not c.get("pit_req") and 0.35 <= wear < 0.7 and s["free_t"] >= 10:
                cand.append((0, "p", "manage", self.pick("manage", x=c["tyre"]), None))
            if on_track and c.get("pit_req") and not s["pit_req"]:
                cand.append((1, "p", "box", self.pick("box", x=c.get("next", "new")), None))
            s["pit_req"] = bool(c.get("pit_req"))
            s["status"] = c["status"]

            # --- engine heat
            et = c.get("et")
            if on_track and et is not None and et >= 124:
                cand.append((1, "d", "engine_hot", self.pick("engine_hot"), ("engine_hot_p", self.pick("engine_hot_p"))))
            elif on_track and et is not None and et >= 120:
                cand.append((1, "p", "engine_hot_p", self.pick("engine_hot_p"), None))

            # --- pit stops
            stops = c.get("stops")
            if c["status"] == "boxed" and s["boxed_t"] is None and (stops is None or stops > s["stops"]):
                s["boxed_t"] = t
                s["stops"] = s["stops"] + 1 if stops is None else stops
                s["last"] = -99.0                              # the box call is done: the stop report may follow at once
            elif c["status"] in ("pit_out", "track") and s["boxed_t"] is not None:
                dur = t - s["boxed_t"]
                s["boxed_t"] = None
                if True:
                    s["exit_t"] = t
                    if dur < 5.5:
                        cand.append((1, "p", "good_stop", self.pick("good_stop", x="%.1f" % dur), None))
                    elif dur < 30:
                        cand.append((1, "p", "slow_stop", self.pick("slow_stop", x="%.1f" % dur), None))
            if racing and s["exit_t"] is not None and t - s["exit_t"] > 12 and c["gap_ahead"] is not None:
                s["exit_t"] = None
                if 0.5 < c["gap_ahead"] < 6:
                    cand.append((0, "p", "push", self.pick("push_out", g="%.1f" % c["gap_ahead"]), None))

            # --- racing: battles, passes
            if racing and not sc and lead_laps >= 1:
                ga, gb = c.get("gap_ahead"), c.get("gap_behind")
                s["hold_t"] = s["hold_t"] + 1.0 if ga is not None and 0 < ga < 0.9 else 0.0
                s["behind_t"] = s["behind_t"] + 1.0 if gb is not None and 0 < gb < 0.7 else 0.0
                if s["hold_t"] >= 8:
                    cand.append((0, "d", "hold", self.pick("hold"), None))
                elif ga is not None and 0.9 <= ga < 2.5 and c["laps"] >= 1:
                    ahead = next((o for o in ranked if o["pos"] == c["pos"] - 1), None)
                    if ahead is not None:
                        cand.append((0, "p", "push", self.pick("push", x=ahead["name"], g="%.1f" % ga), None))
                if s["behind_t"] >= 6:
                    behind = next((o for o in ranked if o["pos"] == c["pos"] + 1), None)
                    if behind is not None:
                        cand.append((0, "p", "behind", self.pick("behind", x=behind["name"], g="%.1f" % gb), None))
                if c.get("drs", 0) > 0.5 and not s["drs"]:
                    cand.append((0, "p", "drs", self.pick("drs"), None))
            s["drs"] = c.get("drs", 0) > 0.5
            if racing and not sc and lead_laps >= 1:
                ga, gb = c.get("gap_ahead"), c.get("gap_behind")
                s["near_t"] = s["near_t"] + 1.0 if gb is not None and 0.7 <= gb < 1.8 else 0.0
                if s["near_t"] >= 5:
                    behind = next((o for o in ranked if o["pos"] == c["pos"] + 1), None)
                    if behind is not None:
                        cand.append((0, "d", "ask_gap", self.pick("ask_gap", x=behind["name"]),
                                     ("gap_info", self.pick("gap_info", x=behind["name"], g="%.1f" % gb))))
                if c["pos"] == 1 and c["laps"] >= 2 and gb is not None:
                    cand.append((0, "p", "lead", self.pick("lead", g="%.1f" % gb), None))
                # blue flag: a car a lap or more ahead is about to come through
                if c["laps"] < lead_laps:
                    for o in ranked:
                        if o["pos"] < c["pos"] and o["laps"] > c["laps"] and o["status"] == "track" and 0 < (c.get("s", 0.0) - o.get("s", 0.0)) % L < 350:
                            cand.append((1, "p", "blue_flag", self.pick("blue_flag", x=o["name"]), None))
                            break
                # the cars around us stopping: undercut or cover
                ahead = next((o for o in ranked if o["pos"] == c["pos"] - 1), None)
                behind = next((o for o in ranked if o["pos"] == c["pos"] + 1), None)
                if ahead is not None and prev_status.get(ahead["id"]) == "track" and ahead["status"] == "pit_in" and s["ga"] is not None and s["ga"] < 6:
                    cand.append((1, "p", "undercut", self.pick("undercut", x=ahead["name"]), None))
                if behind is not None and prev_status.get(behind["id"]) == "track" and behind["status"] == "pit_in" and s["gb"] is not None and s["gb"] < 4:
                    cand.append((1, "p", "cover", self.pick("cover", x=behind["name"]), None))
            s["ga"], s["gb"] = c.get("gap_ahead"), c.get("gap_behind")
            if c["status"] == "pit_in" and not sc:
                other = next((o for o in ranked if o["id"] != c["id"] and o["status"] in ("boxed", "pit_out")), None)
                if other is not None:
                    cand.append((1, "p", "pit_traffic", self.pick("pit_traffic", x=other["name"]), None))
            soc = c.get("soc")
            if racing and not sc and soc is not None and soc < 0.12:
                cand.append((0, "p", "lift_coast", self.pick("lift_coast"), None))

            # --- weather
            if on_track:
                if rain_stop:
                    cand.append((0, "p", "rain_end", self.pick("rain_end"), None))
                if warn:
                    n = max(1, round(fc["in_s"] / lap_s))
                    cand.append((1, "p", "rain_warn", self.pick("rain_warn", x=n), None))
                if rain_start:
                    cand.append((1, "d", "rain", self.pick("rain"), ("bias_wet", self.pick("bias_wet")) if self.rng.random() < 0.5 else None))
                if wet > 0.3 and c["tyre"] in ("soft", "medium", "hard"):
                    cand.append((1, "d", "wet_slick", self.pick("wet_slick"), ("box_inter", self.pick("box_inter"))))
                elif wet < 0.25 and rain < 0.1 and c["tyre"] in ("inter", "wet") and c["laps"] >= 1:
                    cand.append((0, "d", "dry_inter", self.pick("dry_inter"), ("box_slick", self.pick("box_slick"))))

            # --- penalties, track limits
            pen = c.get("penalty", 0.0) or 0.0
            if pen - s["pen"] >= 1.0 and racing:
                cand.append((1, "p", "penalty", self.pick("penalty", x="%d" % round(pen - s["pen"])), None))
            s["pen"] = pen
            tl = c.get("tl", 0) or 0
            if tl > s["tl"] and racing:
                warn3 = tl >= 3
                cand.append((0, "p", "tl_warn" if warn3 else "tl", self.pick("tl_warn", x=tl) if warn3 else self.pick("tl"),
                             ("tl_dr", self.pick("tl_dr"))))
            s["tl"] = tl

            # --- wrecks and yellow flags
            if c.get("out") and c["id"] not in self.wrecks:
                self.wrecks.add(c["id"])
                cand.append((2, "d", "stuck", self.pick("stuck"), ("retire", self.pick("retire"))))
                sector = min(3, max(1, int(c.get("s", 0.0) / L * 3) + 1))
                for o in ranked:
                    if o["id"] == c["id"] or o["status"] != "track":
                        continue
                    ahead_m = (c.get("s", 0.0) - o.get("s", 0.0)) % L
                    if ahead_m < 700:
                        self.say(t, o, "p", "yellow", self.pick("yellow", x=sector), 2)
            elif not c.get("out"):
                self.wrecks.discard(c["id"])

            # --- fastest lap
            best = c.get("best")
            if best and c["laps"] >= 2:
                if self.fastest is None or best < self.fastest - 1e-6:
                    first = self.fastest is None
                    self.fastest = best
                    if not first:
                        cand.append((0, "p", "fastest", self.pick("fastest_p"), ("fastest_dr", self.pick("fastest_dr"))))

            if best and c["laps"] >= 2:
                if s["pb"] is not None and best < s["pb"] - 1e-6 and racing:
                    cand.append((0, "p", "pb", self.pick("pb"), None))
                s["pb"] = best if s["pb"] is None else min(s["pb"], best)
            prev_pos = s["pos"]
            s["pos"] = c["pos"]
            if racing and not sc and lead_laps >= 2 and prev_pos is not None and prev_pos > 3 >= c["pos"]:
                cand.append((0, "p", "podium_run", self.pick("podium_run", p=c["pos"]), None))
            if not s["greeted"]:
                s["greeted"] = True
                if racing and lead_laps == 0 and c["laps"] == 0 and self.rng.random() < 0.5:
                    cand.append((0, "d", "radio_check", self.pick("radio_check"), ("radio_check_p", self.pick("radio_check_p"))))

            # --- the flag
            if c["name"] in (ctx.get("finish") or ()) and c["name"] not in self.finished:
                self.finished.add(c["name"])
                p = list(ctx["finish"]).index(c["name"]) + 1
                key = "p1" if p == 1 else "podium" if p <= 3 else "points" if p <= 10 else "tail"
                cand.append((2, "p", "finish", self.pick(key, p=p), ("thanks", self.pick("finish_dr" if p <= 3 else "thanks"))))

            # --- a quiet check now and then
            if racing and not s["ok_done"] and c["laps"] >= 3 and not now and self.rng.random() < 0.04:
                s["ok_done"] = True
                cand.append((0, "d", "feels_ok", self.pick("feels_ok"), None))

            # emit the most urgent thing this car has to say
            cand.sort(key=lambda x: -x[0])
            for pr, d, kind, text, rep in cand:
                m = self.say(t, c, d, kind, text, pr, lap)
                if m:
                    if rep:
                        self.reply(t, c, rep[0], rep[1], pr=min(pr, 1))
                    else:
                        self.maybe_ack(t, c, d, kind)
                    break

        # overtakes, from the order change (both cars racing on the track)
        if lead_laps >= 1 and not sc and self.last_order:
            for a in ranked:
                prev = self.last_order.get(a["id"])
                if prev is None or a["pos"] >= prev or a["status"] != "track":
                    continue
                b = next((o for o in ranked if o["pos"] == a["pos"] + 1), None)
                pb = self.last_order.get(b["id"]) if b is not None else None
                if b is None or b["status"] != "track" or pb is None or pb >= prev:
                    continue       # b was not ahead of a before: a pit stop or a new car, not a pass
                if a["name"] in self.finished:
                    continue
                m = self.say(t, a, "d", "overtook", self.pick("overtook", x=b["name"]), 0, lap_of.get(a["id"]))
                if m:
                    self.reply(t, a, "good_move", self.pick("good_move", p=a["pos"]), pr=0)
                self.say(t, b, "d", "overtaken", self.pick("overtaken", x=a["name"]), 0, lap_of.get(b["id"]))
        self.last_order = order
        return self._new
