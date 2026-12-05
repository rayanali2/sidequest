# SideQuest transit ticket prototype

Open [index.html](index.html) in a browser. The screen directory links to all eight views. For the continuous flow, start on [Requester home](home.html), create a quest, choose a Scout, then follow the role links through check-in. The requester checkbox and Helper PIN (2042) are both required for the sample receipt. The QR encodes that PIN as plain text.

Names, contact evidence, and quest details are fictional. The shortlist uses fixed sample evidence. The demo passes the edited ask, reward, and Scout selection in the URL. It uses no storage or external services. The home view always shows the two example tickets. Rewards are in CAD, with 20% rounded to the nearest cent for the Scout and the remainder shown for the Helper.

## Tokens

| Tokens | Use |
| --- | --- |
| `--color-*` | Warm canvas and paper, yellow ticket, ink and rules, blue route, red simulation stamp |
| `--font-*`, `--type-*` | System display, body, and monospace faces with fluid headline and ticket sizes |
| `--space-*`, `--radius-*` | Spacing scale, ticket corners, controls, and circular stops |
| `--border*`, `--shadow-ticket` | Strokes and offset ticket edge |
| `--motion-route`, `--ease-route` | Route extension timing, with zero duration for reduced motion |

## Component pieces

- **Ticket** · `.ticket`, `.ticket-part`, and `.ticket-yellow` hold the reference number, ask, place, duration, and reward.
- **Punch-line divider** · `.punch-line` draws a dashed rule with cutouts aligned to the ticket edges.
- **Route line** · `.route` is an ordered list of stops. `data-stage` controls the extent of the line, and `data-animate` is set only on arrival from the Scout or Helper action.
- **Reward chip** · A native radio input with a `.chip` label supplies pointer and keyboard selection. The split preview updates live.
- **Stamp** · `.stamp` identifies a simulated receipt with the text **TEST - simulated**.

The [screenshots](screenshots/) show the directory and all eight views at 390px and 1280px.
