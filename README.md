# SnakeNet

SnakeNet is a multiplayer networking quiz for 2–4 players. Each answer is a fruit on the board. Steer your snake to the correct fruit before anyone else gets there.

## Launch

Install Node.js 22 or later, then open a terminal in this folder.

```sh
npm ci
npm start
```

1. On the host computer, open http://localhost:3000, enter a player name, and choose **Create room**. The host becomes the first player. For a shareable link on the same Wi-Fi, open the LAN address printed under **Players** in the terminal before creating the room.
2. Ask the other players on the same Wi-Fi to open that LAN address on their phones or laptops. They enter their names and the six-digit room PIN. For a one-computer rehearsal, use one extra tab at http://localhost:3000.
3. Keep the host tab open and start when at least one other player has joined. Everyone, including the host, uses the direction pad, arrow keys, or WASD.

The first install downloads the dependencies. The game runs over your local network after installation. If a phone cannot connect, check that it uses the same Wi-Fi, that Windows Firewall allows Node.js on the private network, and that Wi-Fi client isolation is off. No public address is included. Rooms live in memory and end when the host disconnects. If a player loses their connection during a match, they can rejoin a newly created room.

## Match rules

- A 3-second countdown opens a 5-second coin rush before questions 1, 3, 5, 7 and 9. Each rush starts with half the online player count rounded down, with a minimum of one coin. Two or three players compete for one central coin. Four players compete for two coins on opposite sides. The rush ends early when all coins are gone or everyone online has collected one. Leftover coins disappear.
- Every pickup removes a coin for everyone and rerolls your single unused skill, possibly giving the same skill again. A crash loses your held skill, but you can collect another if coins remain. Unused skills carry across questions.
- Press Space or tap the top-right skill button once during each rush or its two races. After using your skill you can still take coins away from rivals. Each new rush restores one use. An unused skill carries over, but uses do not stack.
- Ricochet launches a shell diagonally forward at 45 degrees, angled toward the middle of the board. It moves 16 diagonal steps per second and bounces off walls for the rest of the match, stunning snakes for 2 seconds on contact, including its owner after a bounce. Shells move during coin rushes and races and pause during countdowns and reveals.
- The red mushroom doubles speed for 1 second.
- The ten networking questions and their answer labels are shuffled each match.
- Each round places one fruit per quadrant, at least five tiles apart (straight-line distance) and two tiles from the walls. The server skips the snakes' starting rows and all four positions from the previous round.
- Each question has a 3-second preview, up to a 15-second race, and a 3-second answer reveal. Capturing the correct fruit ends the race early. The full match takes about 4 minutes 10 seconds if every round times out.
- A correct capture gives 100 points and adds two segments to the snake's target length. The final answer is worth 200 points. Only one player can score a correct capture per question. If two heads reach the same tile on the same tick, both crash.
- Snakes start at 10 segments and cannot shrink below 10. A wrong answer removes up to one segment, costs 30 points and pauses the snake for one second. The wrong fruit disappears for everyone for the rest of the round. A collision removes up to two segments and starts a short respawn.
- The leaderboard ranks players by total points. Equal scores share a place.

## Animation and sound

The browser animates movement between confirmed server positions. Enable reduced motion in your system settings to draw each update directly. The speaker button toggles synthesized game sounds and saves your preference in this browser. Audio starts after a click, tap or key press. On narrow screens, match the letters on the fruit to the answer list below the controls.

## Network Monitor

During play, expand or collapse Network Monitor below the leaderboard. It opens by default on desktop and starts collapsed on screens up to 760 pixels wide.

- Each browser probes the server once per second. RTT measures the time to receive the Socket.IO acknowledgement. Jitter is the absolute difference between consecutive RTT samples. The chart shows the last 30 seconds.
- The leaderboard shows each player's previous reported RTT, which can lag the local reading by a second. Green means under 50 ms, amber means 50–149 ms, and red means 150 ms or more. Missing, offline or stale readings show a dash.
- Upload and download count Socket.IO message bytes in decimal KB/s, excluding transport headers. Transport shows the active connection type. Tick rate is the server's configured target, independent of the browser's frame rate.

## Five-minute demo

Create the room and join from two devices or tabs. Start and narrate one wrong-fruit penalty, one correct capture, and a collision if it occurs. Point out the live RTT readout, which measures how long an application message takes to get an acknowledgement from the server. Close with the answer reveal and final leaderboard.

## Verify or change the beta

```sh
npm test
```

The multiplayer suite runs a real HTTP and Socket.IO server with separate clients. The browser handles rendering and sends steering inputs. Node.js computes movement, crashes, and points eight times per second. Clients receive the four answer labels, with the answer key and explanation released during reveal.

Edit `questions.js` to change the bank. Each row contains the prompt, correct answer, three distinct distractors, and a brief explanation. Starter references include [IPv4 routing](https://www.rfc-editor.org/rfc/rfc1812.html), [DNS](https://www.rfc-editor.org/rfc/rfc1034.html), [AAAA records](https://www.rfc-editor.org/rfc/rfc3596.html), [TCP](https://www.rfc-editor.org/rfc/rfc9293.html), [DHCP](https://www.rfc-editor.org/rfc/rfc2131.html), [Ethernet switching](https://www.cisco.com/c/en/us/support/docs/lan-switching/ethernet/12006-chapter22.html), [CIDR](https://www.rfc-editor.org/rfc/rfc4632.html), [private IPv4 ranges](https://www.rfc-editor.org/rfc/rfc1918.html), [round-trip delay](https://www.rfc-editor.org/rfc/rfc2681.html), [ARP](https://www.rfc-editor.org/rfc/rfc826.html), and [HTTPS](https://www.rfc-editor.org/rfc/rfc9110.html#section-4.2.2).


