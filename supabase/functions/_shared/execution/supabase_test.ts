// utils/query/execution/supabase_test.ts
/**
 * Unit tests for Supabase query execution utilities
 *
 * Test Structure (Effect-TS inspired - precise behavioral contracts):
 * 
 * 1. APPLY FILTERS
 *    - All operator translations to Supabase methods
 *    - Null/empty handling
 * 
 * 2. APPLY SORTS
 *    - Order method chaining
 *    - Direction handling (asc/desc)
 *    - Multiple sorts
 * 
 * 3. APPLY PAGINATION
 *    - Cursor mode predicate building
 *    - Offset mode range setting
 *    - Limit + 1 for hasMore detection
 * 
 * 4. EXECUTE COLLECTION QUERY
 *    - Integration of all apply functions
 *    - Base filters handling
 *    - Count strategies
 */

import { describe, it } from '@std/testing/bdd'
import { expect } from '@std/expect'

import {
  applyFilters,
  applySorts,
  applyPagination,
  buildSelectClause,
  applyCursorPagination,
  executeCollectionQuery,
} from './supabase.ts'

import type { FiltersNormalized, SortsNormalized, PaginationNormalized, BaseFiltersNormalized, QuerySpec } from '../query/schemas.ts'

// ============================================================================
// MOCK SUPABASE QUERY BUILDER
// ============================================================================

/**
 * Creates a mock Supabase query builder that records method calls
 * for verification. Each method returns `this` for chaining.
 */
function createMockQueryBuilder() {
  const calls: { method: string; args: unknown[] }[] = []

  const builder = {
    _calls: calls,

    eq(column: string, value: unknown) {
      calls.push({ method: 'eq', args: [column, value] })
      return this
    },

    neq(column: string, value: unknown) {
      calls.push({ method: 'neq', args: [column, value] })
      return this
    },

    gt(column: string, value: unknown) {
      calls.push({ method: 'gt', args: [column, value] })
      return this
    },

    gte(column: string, value: unknown) {
      calls.push({ method: 'gte', args: [column, value] })
      return this
    },

    lt(column: string, value: unknown) {
      calls.push({ method: 'lt', args: [column, value] })
      return this
    },

    lte(column: string, value: unknown) {
      calls.push({ method: 'lte', args: [column, value] })
      return this
    },

    in(column: string, values: unknown[]) {
      calls.push({ method: 'in', args: [column, values] })
      return this
    },

    not(column: string, operator: string, value: unknown) {
      calls.push({ method: 'not', args: [column, operator, value] })
      return this
    },

    like(column: string, pattern: string) {
      calls.push({ method: 'like', args: [column, pattern] })
      return this
    },

    ilike(column: string, pattern: string) {
      calls.push({ method: 'ilike', args: [column, pattern] })
      return this
    },

    is(column: string, value: null) {
      calls.push({ method: 'is', args: [column, value] })
      return this
    },

    order(column: string, options: { ascending: boolean }) {
      calls.push({ method: 'order', args: [column, options] })
      return this
    },

    or(predicate: string) {
      calls.push({ method: 'or', args: [predicate] })
      return this
    },

    range(from: number, to: number) {
      calls.push({ method: 'range', args: [from, to] })
      return this
    },

    limit(count: number) {
      calls.push({ method: 'limit', args: [count] })
      return this
    },

    // Helper to get calls for a specific method
    getCallsFor(method: string) {
      return calls.filter(c => c.method === method)
    },

    // Helper to check if a method was called with specific args
    wasCalledWith(method: string, ...args: unknown[]) {
      return calls.some(c =>
        c.method === method &&
        JSON.stringify(c.args) === JSON.stringify(args)
      )
    }
  }

  return builder
}

// ============================================================================
// TEST FIXTURES
// ============================================================================

function makeFilter(overrides: Partial<FiltersNormalized[0]> = {}): FiltersNormalized[0] {
  return {
    field: 'status',
    operator: 'eq',
    value: 'active',
    ...overrides
  }
}

function makeSort(overrides: Partial<SortsNormalized[0]> = {}): SortsNormalized[0] {
  return {
    field: 'created_at',
    direction: 'desc',
    tiebreaker: false,
    ...overrides
  }
}

function createMockSupabase(
  mockResult: { data: unknown[]; count?: number | null; error?: { message: string } | null }
) {
  const calls: Record<string, unknown[]> = {}

  const supabase: any = {
    _calls: calls,
    _lastQuery: undefined,
    from(table: string) {
      calls.from = [table]
      return {
        select(columns: string, options?: { count?: string; head?: boolean }) {
          calls.select = [columns, options]
          const builder = createMockQueryBuilder()
          const thenable: any = builder
          thenable.then = (resolve: (result: typeof mockResult) => void) => resolve(mockResult)
          supabase._lastQuery = thenable
          return thenable
        }
      }
    }
  }

  return supabase
}

describe('buildSelectClause', () => {
  it('returns * for null selection', () => {
    const result = buildSelectClause(null)
    expect(result).toBe('*')
  })

  it('joins simple fields with comma', () => {
    const result = buildSelectClause({
      type: 'simple',
      fields: ['id', 'name', 'price']
    })

    expect(result).toBe('id,name,price')
  })

  it('extracts fields for specific resourceType in JSON:API selection', () => {
    const result = buildSelectClause(
      {
        type: 'jsonapi',
        fields: {
          products: ['id', 'name'],
          categories: ['name']
        }
      },
      'products'
    )

    expect(result).toBe('id,name')
  })

  it('uses first resource fields when resourceType is not provided', () => {
    const result = buildSelectClause({
      type: 'jsonapi',
      fields: {
        products: ['id', 'name'],
        categories: ['name']
      }
    })

    expect(result === 'id,name' || result === 'name').toBe(true)
  })

  it('returns * when resourceType is not found in JSON:API selection', () => {
    const result = buildSelectClause(
      {
        type: 'jsonapi',
        fields: {
          products: ['id', 'name']
        }
      },
      'orders'
    )

    expect(result).toBe('*')
  })
}
)

// ============================================================================
// 1. APPLY FILTERS
// ============================================================================

describe('applyFilters', () => {
  describe('equality operators', () => {
    it('eq -> query.eq(field, value)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [makeFilter({ operator: 'eq', value: 'published' })])

      expect(query.wasCalledWith('eq', 'status', 'published')).toBe(true)
    })

    it('ne -> query.neq(field, value)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [makeFilter({ operator: 'ne', value: 'draft' })])

      expect(query.wasCalledWith('neq', 'status', 'draft')).toBe(true)
    })
  })

  describe('comparison operators', () => {
    it('gt -> query.gt(field, value)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [makeFilter({ field: 'price', operator: 'gt', value: 100 })])

      expect(query.wasCalledWith('gt', 'price', 100)).toBe(true)
    })

    it('gte -> query.gte(field, value)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [makeFilter({ field: 'price', operator: 'gte', value: 50 })])

      expect(query.wasCalledWith('gte', 'price', 50)).toBe(true)
    })

    it('lt -> query.lt(field, value)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [makeFilter({ field: 'price', operator: 'lt', value: 200 })])

      expect(query.wasCalledWith('lt', 'price', 200)).toBe(true)
    })

    it('lte -> query.lte(field, value)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [makeFilter({ field: 'price', operator: 'lte', value: 150 })])

      expect(query.wasCalledWith('lte', 'price', 150)).toBe(true)
    })
  })

  describe('between operator', () => {
    it('between -> query.gte(field, min).lte(field, max)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'price', operator: 'between', value: [50, 200] })
      ])

      expect(query.wasCalledWith('gte', 'price', 50)).toBe(true)
      expect(query.wasCalledWith('lte', 'price', 200)).toBe(true)
    })
  })

  describe('set operators', () => {
    it('in -> query.in(field, values)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ operator: 'in', value: ['draft', 'published'] })
      ])

      expect(query.wasCalledWith('in', 'status', ['draft', 'published'])).toBe(true)
    })

    it('in with string value -> splits and calls query.in', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ operator: 'in', value: 'draft,published' })
      ])

      expect(query.wasCalledWith('in', 'status', ['draft', 'published'])).toBe(true)
    })

    it('nin -> query.not(field, "in", values)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ operator: 'nin', value: ['archived', 'deleted'] })
      ])

      expect(query.wasCalledWith('not', 'status', 'in', ['archived', 'deleted'])).toBe(true)
    })
  })

  describe('string pattern operators', () => {
    it('contains -> query.like(field, "%value%")', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'title', operator: 'contains', value: 'search' })
      ])

      expect(query.wasCalledWith('like', 'title', '%search%')).toBe(true)
    })

    it('icontains -> query.ilike(field, "%value%")', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'title', operator: 'icontains', value: 'SEARCH' })
      ])

      expect(query.wasCalledWith('ilike', 'title', '%SEARCH%')).toBe(true)
    })

    it('startswith -> query.like(field, "value%")', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'title', operator: 'startswith', value: 'Hello' })
      ])

      expect(query.wasCalledWith('like', 'title', 'Hello%')).toBe(true)
    })

    it('endswith -> query.like(field, "%value")', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'title', operator: 'endswith', value: 'World' })
      ])

      expect(query.wasCalledWith('like', 'title', '%World')).toBe(true)
    })
  })

  describe('null operators', () => {
    it('is_null -> query.is(field, null)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'deleted_at', operator: 'is_null' })
      ])

      expect(query.wasCalledWith('is', 'deleted_at', null)).toBe(true)
    })

    it('is_not_null -> query.not(field, "is", null)', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'published_at', operator: 'is_not_null' })
      ])

      expect(query.wasCalledWith('not', 'published_at', 'is', null)).toBe(true)
    })
  })

  describe('multiple filters', () => {
    it('applies all filters in order', () => {
      const query = createMockQueryBuilder()

      applyFilters(query as any, [
        makeFilter({ field: 'status', operator: 'eq', value: 'published' }),
        makeFilter({ field: 'price', operator: 'gte', value: 50 }),
        makeFilter({ field: 'price', operator: 'lte', value: 200 })
      ])

      const calls = query._calls
      expect(calls).toHaveLength(3)
      expect(calls[0].method).toBe('eq')
      expect(calls[1].method).toBe('gte')
      expect(calls[2].method).toBe('lte')
    })
  })

  describe('null/empty handling', () => {
    it('returns query unchanged when filters is null', () => {
      const query = createMockQueryBuilder()

      const result = applyFilters(query as any, null)

      expect(query._calls).toHaveLength(0)
      expect(result).toBe(query)
    })

    it('returns query unchanged when filters is empty array', () => {
      const query = createMockQueryBuilder()

      const result = applyFilters(query as any, [])

      expect(query._calls).toHaveLength(0)
      expect(result).toBe(query)
    })
  })
})

// ============================================================================
// 2. APPLY SORTS
// ============================================================================

describe('applySorts', () => {
  describe('single sort', () => {
    it('applies ascending sort', () => {
      const query = createMockQueryBuilder()

      applySorts(query as any, [makeSort({ direction: 'asc' })])

      expect(query.wasCalledWith('order', 'created_at', { ascending: true })).toBe(true)
    })

    it('applies descending sort', () => {
      const query = createMockQueryBuilder()

      applySorts(query as any, [makeSort({ direction: 'desc' })])

      expect(query.wasCalledWith('order', 'created_at', { ascending: false })).toBe(true)
    })
  })

  describe('multiple sorts', () => {
    it('chains multiple sorts in order', () => {
      const query = createMockQueryBuilder()

      applySorts(query as any, [
        makeSort({ field: 'created_at', direction: 'desc' }),
        makeSort({ field: 'id', direction: 'asc', tiebreaker: true })
      ])

      const orderCalls = query.getCallsFor('order')
      expect(orderCalls).toHaveLength(2)
      expect(orderCalls[0].args[0]).toBe('created_at')
      expect(orderCalls[1].args[0]).toBe('id')
    })
  })

  describe('null/empty handling', () => {
    it('returns query unchanged when sorts is null', () => {
      const query = createMockQueryBuilder()

      const result = applySorts(query as any, null)

      expect(query._calls).toHaveLength(0)
      expect(result).toBe(query)
    })

    it('returns query unchanged when sorts is empty array', () => {
      const query = createMockQueryBuilder()

      const result = applySorts(query as any, [])

      expect(query._calls).toHaveLength(0)
      expect(result).toBe(query)
    })
  })
})

// ============================================================================
// 3. APPLY PAGINATION
// ============================================================================

describe('applyPagination', () => {
  describe('offset mode', () => {
    it('applies range for offset pagination', () => {
      const query = createMockQueryBuilder()
      const pagination: PaginationNormalized = {
        type: 'offset',
        offset: 20,
        limit: 10
      }

      applyPagination(query as any, pagination)

      expect(query.wasCalledWith('range', 20, 29)).toBe(true)
    })

    it('handles first page (offset 0)', () => {
      const query = createMockQueryBuilder()
      const pagination: PaginationNormalized = {
        type: 'offset',
        offset: 0,
        limit: 20
      }

      applyPagination(query as any, pagination)

      expect(query.wasCalledWith('range', 0, 19)).toBe(true)
    })
  })

  describe('cursor mode', () => {
    it('applies or predicate for cursor pagination (desc)', () => {
      const query = createMockQueryBuilder()
      const pagination: PaginationNormalized = {
        type: 'cursor',
        limit: 20,
        decodedCursor: {
          sortField: 'created_at',
          sortValue: '2024-01-15T10:00:00Z',
          tiebreaker: 'id',
          tiebreakerValue: 'item-123',
          direction: 'desc',
          createdAt: new Date()
        }
      }

      applyPagination(query as any, pagination)

      // Should have .or() call with proper predicate
      const orCalls = query.getCallsFor('or')
      expect(orCalls.length).toBeGreaterThan(0)

      // For desc: (sortField < sortValue) OR (sortField = sortValue AND tiebreaker < tiebreakerValue)
      const predicate = orCalls[0].args[0] as string
      expect(predicate).toContain('created_at')
      expect(predicate).toContain('id')
    })

    it('applies or predicate for cursor pagination (asc)', () => {
      const query = createMockQueryBuilder()
      const pagination: PaginationNormalized = {
        type: 'cursor',
        limit: 20,
        decodedCursor: {
          sortField: 'created_at',
          sortValue: '2024-01-15T10:00:00Z',
          tiebreaker: 'id',
          tiebreakerValue: 'item-123',
          direction: 'asc',
          createdAt: new Date()
        }
      }

      applyPagination(query as any, pagination)

      // For asc: (sortField > sortValue) OR (sortField = sortValue AND tiebreaker > tiebreakerValue)
      const orCalls = query.getCallsFor('or')
      expect(orCalls.length).toBeGreaterThan(0)
    })

    it('requests limit + 1 for hasMore detection', () => {
      const query = createMockQueryBuilder()
      const pagination: PaginationNormalized = {
        type: 'cursor',
        limit: 20,
        decodedCursor: {
          sortField: 'created_at',
          sortValue: '2024-01-15T10:00:00Z',
          tiebreaker: 'id',
          tiebreakerValue: 'item-123',
          direction: 'desc',
          createdAt: new Date()
        }
      }

      applyPagination(query as any, pagination)

      // Should request limit + 1 = 21
      expect(query.wasCalledWith('limit', 21)).toBe(true)
    })

    it('handles first page (no cursor)', () => {
      const query = createMockQueryBuilder()
      const pagination: PaginationNormalized = {
        type: 'cursor',
        limit: 20
        // No cursor = first page
      }

      applyPagination(query as any, pagination)

      // Should just set limit, no .or() predicate
      const orCalls = query.getCallsFor('or')
      expect(orCalls).toHaveLength(0)
      expect(query.wasCalledWith('limit', 21)).toBe(true)
    })
  })
})

describe('applyCursorPagination', () => {
  it('builds correct predicate for descending cursor pagination', () => {
    const query = createMockQueryBuilder()
    const cursor = {
      sortField: 'created_at',
      sortValue: '2024-01-15T10:00:00Z',
      tiebreaker: 'id',
      tiebreakerValue: 'uuid-123',
      direction: 'desc' as const,
      createdAt: new Date()
    }

    applyCursorPagination(query as any, cursor, 20)

    const orCalls = query.getCallsFor('or')
    expect(orCalls).toHaveLength(1)

    const predicate = orCalls[0].args[0] as string
    expect(predicate).toBe(
      'created_at.lt.2024-01-15T10:00:00Z,and(created_at.eq.2024-01-15T10:00:00Z,id.lt.uuid-123)'
    )

    expect(query.wasCalledWith('limit', 21)).toBe(true)
  })

  it('builds correct predicate for ascending cursor pagination', () => {
    const query = createMockQueryBuilder()
    const cursor = {
      sortField: 'created_at',
      sortValue: '2024-01-15T10:00:00Z',
      tiebreaker: 'id',
      tiebreakerValue: 'uuid-123',
      direction: 'asc' as const,
      createdAt: new Date()
    }

    applyCursorPagination(query as any, cursor, 20)

    const orCalls = query.getCallsFor('or')
    expect(orCalls).toHaveLength(1)

    const predicate = orCalls[0].args[0] as string
    expect(predicate).toBe(
      'created_at.gt.2024-01-15T10:00:00Z,and(created_at.eq.2024-01-15T10:00:00Z,id.gt.uuid-123)'
    )

    expect(query.wasCalledWith('limit', 21)).toBe(true)
  })

  it('handles numeric cursor values', () => {
    const query = createMockQueryBuilder()
    const cursor = {
      sortField: 'score',
      sortValue: 98.5,
      tiebreaker: 'id',
      tiebreakerValue: 42,
      direction: 'desc' as const,
      createdAt: new Date()
    }

    applyCursorPagination(query as any, cursor, 10)

    const orCalls = query.getCallsFor('or')
    expect(orCalls).toHaveLength(1)

    const predicate = orCalls[0].args[0] as string
    expect(predicate).toContain('score.lt.98.5')
    expect(predicate).toContain('id.lt.42')
  })

  it('handles values with commas', () => {
    const query = createMockQueryBuilder()
    const cursor = {
      sortField: 'title',
      sortValue: 'Hello, World',
      tiebreaker: 'id',
      tiebreakerValue: 'abc',
      direction: 'desc' as const,
      createdAt: new Date()
    }

    applyCursorPagination(query as any, cursor, 10)

    const orCalls = query.getCallsFor('or')
    expect(orCalls.length).toBeGreaterThan(0)
  })

  it('handles values with parentheses', () => {
    const query = createMockQueryBuilder()
    const cursor = {
      sortField: 'title',
      sortValue: 'Hello (World)',
      tiebreaker: 'id',
      tiebreakerValue: 'abc',
      direction: 'asc' as const,
      createdAt: new Date()
    }

    applyCursorPagination(query as any, cursor, 10)

    const orCalls = query.getCallsFor('or')
    expect(orCalls.length).toBeGreaterThan(0)
  })
})

// ============================================================================
// 4. BASE FILTERS INTEGRATION (IMPORTANT)
// ============================================================================

describe('base filters pattern', () => {
  it('applies base filters before user filters', () => {
    const query = createMockQueryBuilder()

    const baseFilters: FiltersNormalized = [
      { field: 'realm_id', operator: 'eq', value: 'realm-123' },
      { field: 'deleted_at', operator: 'is_null' }
    ]

    const userFilters: FiltersNormalized = [
      { field: 'status', operator: 'eq', value: 'published' }
    ]

    // Apply base filters first (as handlers do)
    applyFilters(query as any, baseFilters)
    applyFilters(query as any, userFilters)

    const calls = query._calls
    expect(calls).toHaveLength(3)

    // Base filters should be first
    expect(calls[0].args).toEqual(['realm_id', 'realm-123'])
    expect(calls[1].args).toEqual(['deleted_at', null])

    // User filter should be last
    expect(calls[2].args).toEqual(['status', 'published'])
  })

  it('base filters cannot be overridden by user filters (they AND together)', () => {
    const query = createMockQueryBuilder()

    const baseFilters: FiltersNormalized = [
      { field: 'deleted_at', operator: 'is_null' }
    ]

    const userFilters: FiltersNormalized = [
      // User tries to override soft-delete filter
      { field: 'deleted_at', operator: 'is_not_null' }
    ]

    applyFilters(query as any, baseFilters)
    applyFilters(query as any, userFilters)

    // Both filters are applied - they AND together
    // This means the query will return no results (correct security behavior)
    const calls = query._calls
    expect(calls).toHaveLength(2)
    expect(calls[0].method).toBe('is')
    expect(calls[1].method).toBe('not')
  })
})

// ============================================================================
// 5. PRODUCTION ENDPOINT SCENARIOS
// ============================================================================

describe('production endpoint scenarios', () => {
  describe('collections list pattern', () => {
    it('applies complete query spec for list endpoint', () => {
      const query = createMockQueryBuilder()

      // Simulate what a list handler does
      const baseFilters: FiltersNormalized = [
        { field: 'realm_id', operator: 'eq', value: 'realm-abc' },
        { field: 'deleted_at', operator: 'is_null' }
      ]

      const userFilters: FiltersNormalized = [
        { field: 'visibility_code', operator: 'eq', value: 'public' },
        { field: 'collection_type', operator: 'in', value: ['reading_list', 'favorites'] }
      ]

      const sorts: SortsNormalized = [
        { field: 'created_at', direction: 'desc', tiebreaker: false },
        { field: 'id', direction: 'desc', tiebreaker: true }
      ]

      const pagination: PaginationNormalized = {
        type: 'offset',
        offset: 0,
        limit: 50
      }

      // Apply in order handlers do
      applyFilters(query as any, baseFilters)
      applyFilters(query as any, userFilters)
      applySorts(query as any, sorts)
      applyPagination(query as any, pagination)

      // Verify complete call chain
      expect(query._calls.length).toBeGreaterThan(5)

      // Filters
      expect(query.wasCalledWith('eq', 'realm_id', 'realm-abc')).toBe(true)
      expect(query.wasCalledWith('is', 'deleted_at', null)).toBe(true)
      expect(query.wasCalledWith('eq', 'visibility_code', 'public')).toBe(true)
      expect(query.wasCalledWith('in', 'collection_type', ['reading_list', 'favorites'])).toBe(true)

      // Sorts
      expect(query.wasCalledWith('order', 'created_at', { ascending: false })).toBe(true)
      expect(query.wasCalledWith('order', 'id', { ascending: false })).toBe(true)

      // Pagination
      expect(query.wasCalledWith('range', 0, 49)).toBe(true)
    })
  })

  describe('search endpoint pattern', () => {
    it('handles text search with contains operator', () => {
      const query = createMockQueryBuilder()

      const filters: FiltersNormalized = [
        { field: 'title', operator: 'icontains', value: 'batman' },
        { field: 'status', operator: 'eq', value: 'published' }
      ]

      applyFilters(query as any, filters)

      expect(query.wasCalledWith('ilike', 'title', '%batman%')).toBe(true)
      expect(query.wasCalledWith('eq', 'status', 'published')).toBe(true)
    })
  })

  describe('date range pattern', () => {
    it('handles date range filters for reporting', () => {
      const query = createMockQueryBuilder()

      const filters: FiltersNormalized = [
        { field: 'created_at', operator: 'gte', value: '2024-01-01T00:00:00Z' },
        { field: 'created_at', operator: 'lt', value: '2024-02-01T00:00:00Z' }
      ]

      applyFilters(query as any, filters)

      expect(query.wasCalledWith('gte', 'created_at', '2024-01-01T00:00:00Z')).toBe(true)
      expect(query.wasCalledWith('lt', 'created_at', '2024-02-01T00:00:00Z')).toBe(true)
    })
  })
})

describe('executeCollectionQuery', () => {
  it('executes basic query without count', async () => {
    const mockResult = {
      data: [{ id: '1' }, { id: '2' }],
      count: undefined,
      error: null
    }

    const supabase = createMockSupabase(mockResult)

    const spec: QuerySpec = {
      pagination: {
        type: 'offset',
        offset: 0,
        limit: 20
      },
      filters: null,
      sorts: null,
      fields: null
    }

    const result = await (executeCollectionQuery as any)(
      supabase,
      'posts',
      spec
    )

    const [body, status] = result as any

    expect(status).toBe(200)
    expect(body.data).toEqual(mockResult.data)
    expect(body.meta.total).toBeNull()

    const selectArgs = supabase._calls.select
    expect(selectArgs[0]).toBe('*')
    expect(selectArgs[1]).toEqual({ count: undefined, head: false })
  })

  it('includes count with strategy when requested', async () => {
    const mockResult = {
      data: [{ id: '1' }],
      count: 42,
      error: null
    }

    const supabase = createMockSupabase(mockResult)

    const spec: QuerySpec = {
      pagination: {
        type: 'offset',
        offset: 0,
        limit: 10
      },
      filters: null,
      sorts: null,
      fields: null
    }

    const result = await (executeCollectionQuery as any)(
      supabase,
      'posts',
      spec,
      {
        includeCount: true,
        countStrategy: 'estimated'
      }
    )

    const [body, status] = result as any

    expect(status).toBe(200)
    expect(body.meta.total).toBe(42)

    const selectArgs = supabase._calls.select
    expect(selectArgs[1]).toEqual({ count: 'estimated', head: false })
  })

  it('applies base filters before user filters', async () => {
    const mockResult = {
      data: [],
      count: 0,
      error: null
    }

    const supabase = createMockSupabase(mockResult)

    const baseFilters: BaseFiltersNormalized = [
      { field: 'realm_id', value: 'realm-123' },
      { field: 'deleted_at', operator: 'is_null' }
    ]

    const spec: QuerySpec = {
      pagination: {
        type: 'offset',
        offset: 0,
        limit: 10
      },
      filters: [
        { field: 'status', operator: 'eq', value: 'published' }
      ],
      sorts: null,
      fields: null
    }

    await (executeCollectionQuery as any)(
      supabase,
      'posts',
      spec,
      { baseFilters }
    )

    const query = supabase._lastQuery
    const calls = query._calls

    expect(calls.length).toBeGreaterThanOrEqual(3)
    expect(calls[0].method).toBe('eq')
    expect(calls[0].args).toEqual(['realm_id', 'realm-123'])
    expect(calls[1].method).toBe('is')
    expect(calls[1].args).toEqual(['deleted_at', null])
    expect(calls[2].method).toBe('eq')
    expect(calls[2].args).toEqual(['status', 'published'])
  })

  it('returns internal server error when Supabase returns error', async () => {
    const mockResult = {
      data: [],
      count: null,
      error: { message: 'Database error' }
    }

    const supabase = createMockSupabase(mockResult)

    const spec: QuerySpec = {
      pagination: {
        type: 'offset',
        offset: 0,
        limit: 10
      },
      filters: null,
      sorts: null,
      fields: null
    }

    const result = await (executeCollectionQuery as any)(
      supabase,
      'posts',
      spec
    )

    const [body, status] = result as any

    expect(status).toBe(500)
    expect(body.detail).toBe('Database error')
    expect(body.instance).toBe('database')
  })
})
