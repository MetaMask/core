import {
  useQuery as useQueryFromTanStack,
  useInfiniteQuery as useInfiniteQueryFromTanStack,
  useMutation as useMutationFromTanStack,
} from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { useInfiniteQuery, useMutation, useQuery } from './hooks.js';

vi.mock('@tanstack/react-query', () => ({
  useQuery: vi.fn(),
  useInfiniteQuery: vi.fn(),
  useMutation: vi.fn(),
}));

describe('useQuery', () => {
  it('calls useQuery from TanStack Query, enforcing that queries are always fresh and disabling retries by default', () => {
    const options = {
      queryKey: ['foo'] as const,
    };
    expect(() => useQuery(options)).not.toThrow();
    expect(useQueryFromTanStack).toHaveBeenCalledWith({
      staleTime: 0,
      retry: false,
      ...options,
    });
  });

  it('turns a numeric `refetchInterval` into a polling interval for the data service, turning off the timer in TanStack Query', () => {
    const options = {
      queryKey: ['foo'] as const,
      refetchInterval: 30_000,
      meta: { bar: 'baz' },
    };
    expect(() => useQuery(options)).not.toThrow();
    expect(useQueryFromTanStack).toHaveBeenCalledWith({
      staleTime: 0,
      retry: false,
      ...options,
      refetchInterval: false,
      meta: { bar: 'baz', dataServicePollingInterval: 30_000 },
    });
  });

  it('passes a `refetchInterval` function through to TanStack Query', () => {
    const options = {
      queryKey: ['foo'] as const,
      refetchInterval: (): number => 30_000,
    };
    expect(() => useQuery(options)).not.toThrow();
    expect(useQueryFromTanStack).toHaveBeenCalledWith({
      staleTime: 0,
      retry: false,
      ...options,
    });
  });
});

describe('useInfiniteQuery', () => {
  it('calls useInfiniteQuery from TanStack Query, enforcing that queries are always fresh and disabling retries by default', () => {
    const options = {
      queryKey: ['foo'] as const,
      initialPageParam: undefined,
      getNextPageParam: (): undefined => undefined,
    };
    expect(() => useInfiniteQuery(options)).not.toThrow();
    expect(useInfiniteQueryFromTanStack).toHaveBeenCalledWith({
      staleTime: 0,
      retry: false,
      ...options,
    });
  });
});

describe('useMutation', () => {
  it('calls useMutation from TanStack Query, disabling retries by default', () => {
    const options = {
      mutationKey: ['foo'] as const,
    };
    expect(() => useMutation(options)).not.toThrow();
    expect(useMutationFromTanStack).toHaveBeenCalledWith({
      retry: false,
      ...options,
    });
  });
});
