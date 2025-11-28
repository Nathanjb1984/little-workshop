# Lucy's Endless Maze

A tiny horror experience built with React, TypeScript, Vite, and Tailwind CSS. Guide Lucy through looping hallways, press the maze-heart button, and race toward the strange wall before the whispering monster drags her back in time.

## Game Loop

- **Maze navigation** – Use the WASD keys or on-screen arrows to move Lucy tile by tile through the hallways.
- **Heartbeat button** – Stand on the glowing center tile and press the on-screen action (or press Space/Enter) to unlock the strange wall for 60 seconds.
- **Strange wall** – The wall looks different on the map. Once it is loose, move into it to escape.
- **Monster whisper** – A black figure chases Lucy. The farther away he is, the louder his whisper plays (headphones recommended). If he reaches Lucy, time rewinds and she restarts at the entrance.
- **Lucy & monster dialogue** – Watch Lucy’s thoughts change as the tall figure gets close and listen for his “Lucy… come home…” line when danger is near.

## Scripts

```bash
# Install dependencies
npm install

# Start the dev server with hot reloading
npm run dev

# Type-check and bundle for production
npm run build

# Preview the production build locally
npm run preview
```

## Controls & Tips

- **Movement**: WASD / Arrow keys / On-screen arrow buttons
- **Press Button**: Space or Enter while standing on the heart tile (or click the on-screen button)
- **Listen**: The whisper volume hints at the monster’s distance. Softer = danger
- **Bigger maze**: The grid is 7×7 with extra dead ends and a clear sigil for the strange wall.
- **Pause**: Tap the on-screen Pause button or press `P` to freeze the loop without losing your bearings.
- **Scoreboard**: Each completed loop is logged with remaining time and move count so you can chase better runs.
- **Retry**: Use *Reset maze* or *Play again* after finishing a run

Audio playback begins only after you click “Step into the maze.” Refresh the page if the whisper gets muted accidentally.
