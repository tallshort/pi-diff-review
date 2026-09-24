# TODO

No open performance work is currently tracked.

## Completed

### Optimize unfocused diff navigation

`move()`, `extendSelection()`, and `jumpToBoundary()` now clamp directly against contiguous line or focused-file bounds instead of allocating and scanning the complete visible-line index array.

Verified behavior:

- Unfocused single-line and page navigation remain clamped at both diff boundaries.
- Focused navigation and selection remain constrained to the active file.
- Start/end jumps work in focused and unfocused modes.
- A regression test exercises the public input path while making visible-index construction fail.

Measured against the immediately previous `reviewed-count` milestone using the fixed anonymized snapshots in `benchmark/results/latest.json`:

| Operation           | Small (45 lines) | Medium (203 lines) | Large (2,368 lines) | Month (42,455 lines) |
| ------------------- | ---------------: | -----------------: | ------------------: | -------------------: |
| Continuous move     |            +1.2% |              +0.7% |               +0.1% |               +27.6% |
| Page move           |            -0.4% |              +1.5% |               +1.3% |               +25.1% |
| Selection extension |            +0.1% |              +0.5% |               +0.7% |               +27.5% |
| Boundary jump       |            +1.4% |              +1.7% |               +2.6% |               +20.5% |

Small-, medium-, and large-workload differences are within measurement noise. The improvement becomes clear on month-aggregate diffs, as expected from removing `O(total lines)` allocation and scanning from each input.
