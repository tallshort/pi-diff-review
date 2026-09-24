# Benchmark comparison

Generated: 2026-09-24T03:39:27.967Z

The dataset is anonymized: no repository paths, commit refs, file paths, diff content, or commit messages are included.

Environment: Node v24.20.0, linux/arm64, 20 samples after 5 warmups.

## Aggregate median speedup

| Metric         | Speedup |
| -------------- | ------: |
| parse          |   1.04× |
| initialRender  |  11.84× |
| repeatedRender |   1.18× |
| continuousMove |   1.10× |
| pageMove       |   1.17× |
| focusedMove    |   1.92× |
| fileJump       |   1.25× |

## Key scenarios

| Scenario | Review lines | Changed lines | Files | Initial baseline | Initial current | Initial speedup | Move speedup | Focused speedup |
| -------- | -----------: | ------------: | ----: | ---------------: | --------------: | --------------: | -----------: | --------------: |
| small    |           45 |            20 |     1 |          0.92 ms |         0.79 ms |           1.17× |        0.99× |           1.55× |
| medium   |          203 |           133 |     3 |          2.96 ms |         0.93 ms |           3.20× |        1.00× |           3.43× |
| large    |         2368 |          1462 |    20 |         29.04 ms |         1.29 ms |          22.50× |        0.99× |           1.32× |
| month    |        42455 |         37841 |   197 |       1232.44 ms |         5.28 ms |         233.30× |        1.51× |           1.94× |

Speedups above 1.0 favor the current implementation. Treat sub-millisecond differences as noise unless repeated runs show the same trend.
