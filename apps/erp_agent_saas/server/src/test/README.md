/**
 * Backend integration smoke (vitest): runs the API server in-process on a
 * temporary database and exercises login, CRUD, the sales→stock→audit flow,
 * agent runtime with approval, RBAC and tenant isolation.
 *
 * NOTE: kept as a manual script because it needs the built dist; the vitest
 * suite in tests/ covers the same paths with an in-memory DB.
 */
