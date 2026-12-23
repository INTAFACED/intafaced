# How a piece of the new front reaches the beta

- **Send only files of this folder.** Then nothing a neighbour merges starts your checks again, however wide the piece is. What it needs from outside (a reader in `features/`, a service) goes first, in a small pull request of its own: main changes `features/trade` about every half hour, and each time it restarts every waiting change that touches the order or wallet code there.
- **One builder, one folder,** such as `ui/desk/` or `ui/home/`, branched from main and never from another builder's branch. `boot.tsx`, `plug.ts`, `plug/` and `live/` are shared: change them in small pull requests, one at a time.
- **What looks can be wide, what acts stays small.** At most about 600 files and 3 MB of diff: the review refuses more than 4 MB. One fault anywhere sends the whole piece back for another round, and it finds more in a small piece, so anything that sends an order or moves money goes alone.
- **Pictures may come along:** the review looks at each new one. A new font needs its source and its licence named in the change.
- **Open it once, when it is finished:** ready (the review doesn't read a draft), with the label `design` and squash auto-merge on. It lands about 10 minutes later and is on the beta, behind the private switch, about 16 minutes after that. Wide or small makes little difference.
- **These start every check again:** your own push, main changing a file you change too, and a conflict, which you solve yourself. Main moving anywhere else doesn't.
- **Did you build on a branch that has landed since?** `git rebase --onto origin/main <its last commit>`. A plain merge conflicts, because main holds it as one new commit.
- **Everybody else sees no difference,** and each change proves it: `wall.test.ts` refuses old parts in here and any way in but the door, and today's app is walked before the merge and after it. The play-money engine (`practice/`, `house/`) can't come along.
