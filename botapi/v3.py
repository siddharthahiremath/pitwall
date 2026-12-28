"""Expand the shared road snapshot only in each v3 runner."""


def sensors(state, world, length):
    state["api"] = 3
    env = world.get("x3", {})
    state["weather"] = dict(state.get("weather", {}), wind=list(env.get("wind", [0., 0.])),
                            air_temp=env.get("air_temp", 22.), track_temp=env.get("track_temp", 34.))
    cells = env.get("map")
    me = state["me"]
    for point in state["ahead"]:
        if cells:
            i = int(((me["s"] + point["d"]) % length) // env["cell"])
            rows = cells[i]
        else:
            rows = [[1., state["weather"].get("wetness", 0.), 0., 0.]] * 3
        point["lines"] = {name: dict(zip(("grip", "wetness", "rubber", "marbles"), row))
                          for name, row in zip(("right", "center", "left"), rows)}
        point.update(point["lines"]["center"])
