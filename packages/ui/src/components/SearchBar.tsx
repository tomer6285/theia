import React, { useState, useEffect, useRef } from 'react';
import { colors } from '../theme/colors';

export interface SearchBarProps {
  placeholder?: string;
  onSearch: (query: string) => void;
  debounceMs?: number;
  initialValue?: string;
  onFocus?: () => void;
  onBlur?: () => void;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  placeholder = 'Search movies, series, anime...',
  onSearch,
  debounceMs = 300,
  initialValue = '',
  onFocus,
  onBlur,
}) => {
  const [query, setQuery] = useState(initialValue);
  const [isFocused, setIsFocused] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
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
        height: 50,
        borderRadius: 16,
        backgroundColor: colors.bg.elevated,
        border: `1px solid ${isFocused ? colors.border.focus : colors.border.subtle}`,
        boxShadow: 'none',
        padding: '0 16px',
        boxSizing: 'border-box',
        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        touchAction: 'manipulation',
      }}
    >
      <span aria-hidden="true" style={{
        position: 'relative',
        width: 15,
        height: 15,
        flexShrink: 0,
        borderRadius: '50%',
        border: '2px solid currentColor',
        color: colors.accent.primary,
        marginRight: 14,
      }}>
        <span style={{
          position: 'absolute',
          width: 6,
          height: 2,
          right: -5,
          bottom: -2,
          backgroundColor: 'currentColor',
          transform: 'rotate(45deg)',
        }} />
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
            inputRef.current?.focus();
          }}
          style={{
            background: 'transparent',
            border: 'none',
            color: colors.text.primary,
            width: 44,
            height: 44,
            flexShrink: 0,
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
    </div>
  );
};
