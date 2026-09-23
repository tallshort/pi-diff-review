# Changelog

## Unreleased

### Performance

- Cache the reviewed-overlay line count so rendering the review header no longer scans the entire diff on every frame. The cache is refreshed when a hunk is marked or unmarked as reviewed.
