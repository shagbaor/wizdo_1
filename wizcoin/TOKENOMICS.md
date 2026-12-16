# $WIZ Tokenomics

**Max supply: 1,000,000,000 $WIZ.** Fixed. No minting beyond this, and burns lower it.

| Allocation | Share | Amount | Terms |
|---|---|---|---|
| Mining rewards | 60% | 600,000,000 | Paid out to miners on this site, with halvings |
| Liquidity | 20% | 200,000,000 | Paired at launch, LP tokens locked for 12 months |
| Community & airdrops | 15% | 150,000,000 | 50M for site bonuses (welcome and referral), 100M for campaigns, creators and quests |
| Team | 5% | 50,000,000 | 6-month cliff, then 12-month linear vest |

The server enforces everything in this section; the numbers are in `TOKENOMICS` in `server.js`.

## Mining rewards (600M)

- Every coin a miner earns is taken out of the mining pool. The server caps each payout at what's left,
  so the total mined can never exceed the pool.
- **Halvings.** Rewards halve each time the *unmined* pool halves:

  | Epoch | Starts when mined reaches | Base rate | Per 6h session |
  |---|---|---|---|
  | 0 | 0 | 12 WIZ/hr | 72 |
  | 1 | 300M | 6 WIZ/hr | 36 |
  | 2 | 450M | 3 WIZ/hr | 18 |
  | 3 | 525M | 1.5 WIZ/hr | 9 |
  | … | … | … | … |

  Rig levels and referral boosts are multiplied by the same factor. Coins recycled into the pool
  (see the burn section) push the next halving back.
- **How long it lasts.** A miner who restarts every 6 hours earns 48 WIZ/day at base rate in epoch 0.
  With 10,000 such miners the first halving comes after about 625 days; with 100,000, after about 62.
  The schedule adapts to demand: more miners means halvings come sooner, so the pool runs out more slowly.

## Sinks: burn and recycle

Rig upgrades cost $WIZ (50 WIZ for level 1, ×1.6 per level, up to level 20).
Every upgrade is split:

- **50% burned.** Removed from max supply forever.
- **50% recycled.** Returned to the mining pool for future miners.

This gives the coin a constant use, and the more people upgrade, the lower the max supply goes.

## Bonuses (50M of the community pool)

- Welcome bonus: 100 WIZ.
- Joining with a referral code: +50 WIZ. The referrer gets +3 WIZ/hr base rate, which also halves with each epoch.
- When the 50M bonus pool is used up, new accounts start at 0 and only mining pays.

## The ledger

The server keeps a supply ledger (`mined`, `bonuses`, `burned`, `recycled`) and checks after every action that

```
sum of all balances = mined + bonuses - burned - recycled
```

`GET /api/tokenomics` exposes all of these live; the landing page and dashboard read from it.
`test/tokenomics.test.js` drains a small pool through 40 rounds of mining and checks this invariant, the cap,
the halvings, the burn and the bonus cap on every round.

## Launch (planned)

Mined balances are off-chain points until launch. The plan is to let users claim their balance 1:1 as tokens
from the 600M mining allocation. Because the site can never pay out more than that allocation,
every point can be backed. This needs a wallet connection and a claim contract, which are not built yet.
