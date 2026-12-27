// Test-only exports for the existing consumer regressions covering the extracted browser.
export { createOrdinaryListScope, excludeWatchedGroups, ordinaryCurrent } from './ordinary-list-scope'
export { INITIAL_SEARCH_LANES, mergeSearchPages, runSearchLanes, searchFeedback, updateSearchLanes } from './sidebar-search'
// @deepseek-ai/dsh-client-ui-workspace 0.4.0-rc.1, src/client/tree.ts.
export { deriveSearchResults, matchSessionMetadata, sessionSearchIndex } from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
