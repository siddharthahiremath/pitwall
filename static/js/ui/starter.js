// Shared by the garage, the live practice guide and the generated Python.
export const wings = { grip: 7, balanced: 5, speed: 3 };
export const passDistance = { early: 44, normal: 32, late: 22 };

// Keep each setup within the 60-point cap. Unspecified levels default to five.
export function starterCode(setup, pass) {
  const wing = wings[setup], efficiency = 10 - wing;
  const gap = passDistance[pass];
  return `API = 4

# Change these settings, then try another lap in Practice.
PASS_DISTANCE = ${gap}  # metres


def setup(ctx):
    return {"downforce": ${wing}, "drag": ${efficiency}}


def drive(state):
    # The built-in driver handles steering and speed. Choose a line in metres.
    line = 0.0
    for car in state["cars"]:
        if car["in_pit"] or not -7 < car["track_gap"] < PASS_DISTANCE:
            continue
        # Stay on our side of the other car until we are clear.
        offset = car["lateral_offset"]
        if abs(offset) < 5:
            line = -3.5 if offset >= state["me"]["lateral_offset"] else 3.5
            break
    return {"line": line}
`;
}
