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
| Continuous move     |            +0.9% |              +1.1% |               -0.2% |               +27.4% |
| Page move           |            -0.2% |              +1.8% |               +2.8% |               +25.3% |
| Selection extension |            -0.7% |              +0.1% |               +1.3% |               +28.0% |
| Boundary jump       |            -1.2% |              +1.3% |               +2.0% |               +21.4% |

Small-, medium-, and large-workload differences are within measurement noise. The improvement becomes clear on month-aggregate diffs, as expected from removing `O(total lines)` allocation and scanning from each input.
