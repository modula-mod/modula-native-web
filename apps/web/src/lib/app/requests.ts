// Per-surface stale-response guards. A slow earlier request must never
// overwrite the view the person is looking at now: switch feed mode twice
// on a slow connection and the older page could land last, posts and
// cursor from one mode under the other mode's tab; open identity A then B
// quickly and A could land last while the navigation says B.
//
// One sequencer per surface (feed, identity, search, discover, activity,
// Hub). A fresh load calls begin(), which makes every earlier token for
// that surface stale; load-more calls capture(), so it belongs to the
// load that produced its cursor and dies with it. Callers check the token
// before any assignment, errors included.

export interface RequestSequencer {
  /** Start a new generation, staling every earlier token. Returns the
   *  check for "am I still the latest load of this surface?" */
  begin(): () => boolean;
  /** A token for the current generation without staling anything — for
   *  load-more and other work that must not outlive the load it extends. */
  capture(): () => boolean;
}

export function createRequestSequencer(): RequestSequencer {
  let latest = 0;
  const token = (generation: number) => () => generation === latest;
  return {
    begin() {
      latest += 1;
      return token(latest);
    },
    capture() {
      return token(latest);
    },
  };
}

/** Run work as the latest generation of a surface. A response that a
 *  newer load has staled comes back as { stale: true } — never assigned,
 *  never reported — and a staled failure is swallowed the same way, so a
 *  slow earlier request can neither overwrite nor error over what the
 *  person is looking at now. A current failure still throws. */
export type LatestResult<T> = { stale: true } | { stale: false; value: T };

export async function runLatest<T>(
  sequencer: RequestSequencer,
  work: () => Promise<T>,
): Promise<LatestResult<T>> {
  const isCurrent = sequencer.begin();
  try {
    const value = await work();
    return isCurrent() ? { stale: false, value } : { stale: true };
  } catch (e) {
    if (!isCurrent()) return { stale: true };
    throw e;
  }
}
