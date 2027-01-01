# Remote System (process kind)

CORE Library process kind, loaded automatically in every project. One process per
**system at another site** - another Rasbora on a computer, a server or a Raspberry
Pi, or any system that speaks the link's interface (`docs/LINK.md`).

- The remote system **calls itself**: it reports its objects over HTTPS and takes the
  settings and commands waiting for it with the answer. Its site opens no port.
- A **lost connection loses nothing**: the changes wait in the queue, go out with every
  answer until their result comes back, and are never made twice. A change still waiting
  can be taken back.
- Its **objects** (an aquarium...) appear in the panel of their kind beside this
  system's own ones, with the same forms.
- Its **warnings and errors** become this process's messages: the logs, the rights and
  the notifications of a remote site are the usual ones.

## Connecting one

1. Create the process (Library -> Processes -> Remote System), open its panel, make the
   key. It is shown once; only its hash is kept.
2. At the other system, in its `.env`: `LINK_URL` (this system's address +
   `/api/link/v1/report`), `LINK_TOKEN` (the key), `LINK_USER` - the account there whose
   rights the changes from here use; without it the other side only looks.

## Settings

| Setting | Default | |
|---|---|---|
| `place` | - | where it is, instead of the place it reports |
| `url` | - | its own interface, if it can be opened from here |
| `offlineAfterMin` | 10 | no report this long - a warning |
| `lostAfterHours` | 24 | no report this long - an error |

## Messages

`offline` (warning), `lost` (error), and `<object>:<code>` - the object's own ones. While
there is no connection the last known ones stay: nobody can say they are over.
