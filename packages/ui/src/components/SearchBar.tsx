import React, { useState, useEffect, useRef } from 'react';
import { colors } from '../theme/colors';

export interface SearchBarProps {
  inputRef?: React.Ref<HTMLInputElement>;
  placeholder?: string;
  onSearch: (query: string) => void;
  debounceMs?: number;
  trailingControl?: React.ReactNode;
  initialValue?: string;
  onFocus?: () => void;
  onBlur?: () => void;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  inputRef,
  placeholder = 'Search movies, series, anime...',
  onSearch,
  debounceMs = 300,
  initialValue = '',
  trailingControl,
  onFocus,
  onBlur,
}) => {
  const [query, setQuery] = useState(initialValue);
  const [isFocused, setIsFocused] = useState(false);

  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;
  useEffect(() => { setQuery(initialValue); }, [initialValue]);
  useEffect(() => {
    const timer = setTimeout(() => {
      onSearchRef.current(query);
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [query, debounceMs]);

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        width: '100%',
        height: 'var(--search-height, 50px)',
        borderRadius: 'var(--search-radius, 12px)',
        backgroundColor: colors.bg.elevated,
        border: `1px solid ${isFocused ? colors.border.focus : colors.border.subtle}`,
        boxShadow: 'none',
        padding: '0 var(--search-padding, 16px)',
        boxSizing: 'border-box',
        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        touchAction: 'manipulation',
      }}
    >
      <span
        style={{
          fontSize: '18px',
          color: colors.text.muted,
          marginRight: 12,
          userSelect: 'none',
          display: 'flex',
          alignItems: 'center',
          transition: 'color 0.2s ease',
        }}
      >
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
      </span>

      <input
        ref={inputRef}
        className="theia-search-input"
        type="search"
        aria-label={placeholder}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => {
          setIsFocused(true);
          onFocus?.();
        }}
        onBlur={() => {
          setIsFocused(false);
          onBlur?.();
        }}
        placeholder={placeholder}
        style={{
          flex: 1,
          minWidth: 0,
          height: '100%',
          background: 'transparent',
          border: 'none',
          color: colors.text.primary,
          fontSize: '16px', // 16px prevents iOS safari auto-zoom on input focus!
          outline: 'none',
          WebkitAppearance: 'none',
        }}
      />

      {query.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setQuery('');
            onSearch('');
          }}
          style={{
            background: colors.border.subtle,
            border: 'none',
            color: colors.text.primary,
            width: 32,
            flexShrink: 0,
            height: 32,
            borderRadius: 12,
            fontSize: '16px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            userSelect: 'none',
            WebkitTapHighlightColor: 'transparent',
            touchAction: 'manipulation',
            marginLeft: 8,
          }}
          aria-label="Clear search"
        >
          ✕
        </button>
      )}
      {trailingControl}
    </div>
  );
};
