import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { ChevronDown, Search, X } from './icons';
import { rankNodeOptions } from '../utils/node-search';

/**
 * @typedef {Object} DropdownOption
 * @property {string} value
 * @property {string} label
 *
 * @typedef {Object} Props
 * @property {string} id
 * @property {DropdownOption[]} [options]
 * @property {string} value
 * @property {(value: string) => void} onChange
 * @property {string} [placeholder]
 * @property {string} [clearLabel] Distinct accessible name for the clear
 *   control (PR-20: two "Clear selection" buttons gave no field context).
 */

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
export default function SearchableDropdown(props) {
  const { id, options = [], value, onChange, placeholder = '-- Select location --', clearLabel = 'Clear selection' } = props;
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const containerRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const inputRef = useRef(/** @type {HTMLInputElement | null} */ (null));

  // Find the selected option's label to display in the input
  const selectedOption = useMemo(
    () => options.find(opt => opt.value === value),
    [options, value]
  );

  // Filtered + ranked options (PR-13 slices 8-9): matching is case- and
  // diacritic-insensitive, and order is exact > prefix > word-start >
  // substring with dataset order inside a tier. The dropdown's keyboard,
  // highlight and selection behaviour is unchanged.
  const filteredOptions = useMemo(() => rankNodeOptions(options, searchQuery), [options, searchQuery]);

  // Close resets query + highlight in the event handlers that close,
  // instead of effects reacting to state after the fact. Highlight
  // resets only when the query actually changes ('' -> '' kept the old
  // highlight index across reopen, exactly as the old effect did).
  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    if (searchQuery !== '') {
      setSearchQuery('');
      setHighlightedIndex(0);
    }
  }, [searchQuery]);

  // Close dropdown when clicking outside
  useEffect(() => {
    /** @param {MouseEvent} event */
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(/** @type {Node} */ (event.target))) {
        closeDropdown();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [closeDropdown]);

  // Keep the active descendant visible (PR-11 slice 3). Instant
  // ('auto') in all cases: smooth scrolling made mouse-hover highlight
  // changes visibly jump the list, and instant is trivially
  // reduced-motion safe (a11y rerun nit).
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) {
      return;
    }
    document.getElementById(`${id}-option-${highlightedIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, highlightedIndex, id]);

  const handleSelect = useCallback(
    /** @param {string} optionValue */
    (optionValue) => {
      onChange(optionValue);
      closeDropdown();
    },
    [onChange, closeDropdown]
  );

  /** @param {import('react').KeyboardEvent<HTMLInputElement>} e */
  const handleKeyDown = (e) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
        setIsOpen(true);
        e.preventDefault();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        setHighlightedIndex(prev => 
          prev < filteredOptions.length - 1 ? prev + 1 : 0
        );
        e.preventDefault();
        break;
      case 'ArrowUp':
        setHighlightedIndex(prev =>
          prev > 0 ? prev - 1 : filteredOptions.length - 1
        );
        e.preventDefault();
        break;
      case 'Home':
        if (filteredOptions.length > 0) {
          setHighlightedIndex(0);
        }
        e.preventDefault();
        break;
      case 'End':
        if (filteredOptions.length > 0) {
          setHighlightedIndex(filteredOptions.length - 1);
        }
        e.preventDefault();
        break;
      case 'PageDown':
        if (filteredOptions.length > 0) {
          setHighlightedIndex(prev => Math.min(filteredOptions.length - 1, Math.max(prev, 0) + 10));
        }
        e.preventDefault();
        break;
      case 'PageUp':
        if (filteredOptions.length > 0) {
          setHighlightedIndex(prev => Math.max(0, prev - 10));
        }
        e.preventDefault();
        break;
      case 'Enter':
        if (filteredOptions[highlightedIndex]) {
          handleSelect(filteredOptions[highlightedIndex].value);
        }
        e.preventDefault();
        break;
      case 'Escape':
        closeDropdown();
        e.preventDefault();
        break;
      case 'Tab':
        closeDropdown();
        break;
      default:
        break;
    }
  };

  return (
    <div className="searchable-dropdown-container" ref={containerRef} id={`combobox-container-${id}`}>
      <div 
        className={`searchable-dropdown-control ${isOpen ? 'is-open' : ''}`}
        onClick={() => {
          setIsOpen(true);
          inputRef.current?.focus();
        }}
      >
        <span className="dropdown-search-icon">
          <Search size={16} />
        </span>
        
        <input
          ref={inputRef}
          type="text"
          id={id}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={isOpen ? `${id}-listbox` : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            isOpen && filteredOptions[highlightedIndex]
              ? `${id}-option-${highlightedIndex}`
              : undefined
          }
          className="dropdown-search-input"
          placeholder={selectedOption ? selectedOption.label : placeholder}
          value={isOpen ? searchQuery : (selectedOption ? selectedOption.label : '')}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setHighlightedIndex(0);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          autoComplete="off"
        />

        {value && !isOpen && (
          <button
            type="button"
            className="clear-dropdown-btn"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            aria-label={clearLabel}
          >
            <X size={14} />
          </button>
        )}

        <span className="dropdown-chevron-icon">
          <ChevronDown size={16} />
        </span>
      </div>

      {/* Always mounted, text toggled only (sol-loop R1 S1): a live
          region that mounts together with its text is not reliably
          announced by several SR/browser combinations. */}
      <div className="sr-only" role="status" aria-live="polite">
        {isOpen && filteredOptions.length === 0 ? 'No locations match your search' : ''}
      </div>

      {isOpen && (
        <ul
          className="dropdown-options-list"
          role="listbox"
          id={`${id}-listbox`}
          aria-labelledby={`${id}-label`}
        >
          {filteredOptions.length > 0 ? (
            filteredOptions.map((option, index) => {
              const isSelected = option.value === value;
              const isHighlighted = index === highlightedIndex;
              return (
                <li
                  key={option.value}
                  id={`${id}-option-${index}`}
                  className={`dropdown-option-item ${isSelected ? 'selected' : ''} ${isHighlighted ? 'highlighted' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelect(option.value);
                  }}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  role="option"
                  aria-selected={isSelected}
                >
                  <span className="option-label">{option.label}</span>
                  {isSelected && <span className="option-checkmark" aria-hidden="true">✓</span>}
                </li>
              );
            })
          ) : (
            <li className="dropdown-no-results" role="presentation">No locations match your search</li>
          )}
        </ul>
      )}
    </div>
  );
}
