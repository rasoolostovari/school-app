'use client';

import React, { useState, useEffect, useMemo, useRef, Children, isValidElement } from 'react';
import { createPortal } from 'react-dom';
import {
  HiOutlineChevronDown,
  HiOutlineCheck,
  HiOutlineXMark,
  HiOutlineMagnifyingGlass,
  HiOutlineListBullet,
} from 'react-icons/hi2';
import styles from './CustomSelect.module.css';

function extractText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node) && node.props?.children !== undefined) {
    return extractText(node.props.children);
  }
  return '';
}

function parseOptionsFromChildren(children, group = null, out = []) {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    if (child.type === React.Fragment) {
      parseOptionsFromChildren(child.props?.children, group, out);
      return;
    }
    if (child.type === 'optgroup') {
      const label = child.props?.label || null;
      parseOptionsFromChildren(child.props?.children, label, out);
      return;
    }
    if (child.type === 'option') {
      const text = extractText(child.props?.children).trim();
      const rawVal = child.props?.value;
      const value = rawVal !== undefined && rawVal !== null ? String(rawVal) : text;
      out.push({
        value,
        label: text || value,
        disabled: Boolean(child.props?.disabled),
        group,
      });
    }
  });
  return out;
}

/**
 * Reusable custom select dropdown (bottom sheet on mobile, compact dialog on desktop).
 * Drop-in replacement for native <select> so Android WebView never shows its bulky radio modal.
 */
export default function CustomSelect({
  id,
  name,
  value,
  defaultValue,
  onChange,
  onFocus,
  onBlur,
  disabled = false,
  required = false,
  className = '',
  style,
  title,
  placeholder,
  sheetTitle,
  searchable,
  children,
  options: optionsProp,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [inferredTitle, setInferredTitle] = useState('');
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(
    defaultValue !== undefined && defaultValue !== null ? String(defaultValue) : ''
  );
  const triggerRef = useRef(null);

  const parsedOptions = useMemo(() => {
    if (Array.isArray(optionsProp)) {
      return optionsProp.map((opt) => ({
        value: String(opt.value ?? ''),
        label: String(opt.label ?? opt.value ?? ''),
        disabled: Boolean(opt.disabled),
        group: opt.group || null,
      }));
    }
    return parseOptionsFromChildren(children);
  }, [optionsProp, children]);

  const currentValue = isControlled
    ? value === null || value === undefined
      ? ''
      : String(value)
    : internalValue;

  const selectedOption = useMemo(
    () => parsedOptions.find((opt) => opt.value === currentValue) || null,
    [parsedOptions, currentValue]
  );

  // Like native <select>, fall back to the first option when uncontrolled and empty
  const displayOption =
    selectedOption ||
    (!placeholder && parsedOptions.length > 0 && currentValue === '' ? parsedOptions[0] : null);

  const displayText = displayOption ? displayOption.label : placeholder || 'انتخاب کنید...';
  const showSearch = searchable !== undefined ? Boolean(searchable) : parsedOptions.length >= 8;

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return parsedOptions;
    return parsedOptions.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [parsedOptions, query]);

  const resolveSheetTitle = () => {
    if (sheetTitle) return sheetTitle;
    if (ariaLabel) return ariaLabel;
    if (title) return title;
    if (typeof document !== 'undefined' && id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        const txt = lbl?.textContent?.replace(/\*/g, '').trim();
        if (txt) return txt;
      } catch {}
    }
    if (typeof window !== 'undefined' && triggerRef.current) {
      const parentLabel = triggerRef.current.closest('label');
      if (parentLabel) {
        const txt = parentLabel.textContent?.replace(/\*/g, '').trim();
        if (txt && txt.length <= 60) return txt;
      }
      const fieldWrap = triggerRef.current.parentElement;
      const siblingLabel = fieldWrap?.querySelector(':scope > label');
      if (siblingLabel) {
        const txt = siblingLabel.textContent?.replace(/\*/g, '').trim();
        if (txt && txt.length <= 60) return txt;
      }
    }
    return 'انتخاب گزینه';
  };

  const handleOpen = (e) => {
    if (disabled) return;
    setInferredTitle(resolveSheetTitle());
    setQuery('');
    setOpen(true);
    onFocus?.(e);
  };

  const handleClose = () => {
    setOpen(false);
    setQuery('');
    onBlur?.({ target: { value: currentValue, name, id } });
  };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const handleSelect = (opt) => {
    if (opt.disabled) return;
    if (!isControlled) {
      setInternalValue(opt.value);
    }
    setOpen(false);
    setQuery('');
    const syntheticEvent = {
      target: { value: opt.value, name, id },
      currentTarget: { value: opt.value, name, id },
      preventDefault: () => {},
      stopPropagation: () => {},
    };
    onChange?.(syntheticEvent);
  };

  // Preserve group headings cleanly in option order
  const renderedEntries = [];
  let lastGroup = null;
  for (const opt of filteredOptions) {
    if (opt.group && opt.group !== lastGroup) {
      lastGroup = opt.group;
      renderedEntries.push({ type: 'group', key: `grp-${opt.group}`, label: opt.group });
    }
    renderedEntries.push({ type: 'option', key: `opt-${opt.value}-${renderedEntries.length}`, opt });
  }

  // Strip native select arrow background-image without breaking gradient backgrounds
  const triggerStyle = style
    ? { ...style, appearance: 'none', WebkitAppearance: 'none' }
    : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        name={name}
        type="button"
        disabled={disabled}
        title={title || displayText}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid={dataTestId}
        className={`${styles.trigger} ${className}`.trim()}
        style={triggerStyle}
        onClick={handleOpen}
      >
        <span
          className={`${styles.triggerLabel} ${!displayOption ? styles.triggerPlaceholder : ''}`.trim()}
        >
          {displayText}
        </span>
        <HiOutlineChevronDown
          className={`${styles.triggerChevron} ${open ? styles.triggerChevronOpen : ''}`.trim()}
        />
      </button>

      {required && (
        <input
          type="text"
          tabIndex={-1}
          aria-hidden="true"
          required
          value={currentValue}
          onChange={() => {}}
          className={styles.hiddenRequiredInput}
        />
      )}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={styles.backdrop}
            dir="rtl"
            onClick={handleClose}
          >
            <div
              className={styles.sheet}
              role="listbox"
              aria-label={inferredTitle || 'انتخاب گزینه'}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.handleBar} />
              <div className={styles.header}>
                <div className={styles.headerTitleWrap}>
                  <HiOutlineListBullet className={styles.headerIcon} />
                  <span className={styles.headerTitle}>{inferredTitle || 'انتخاب گزینه'}</span>
                </div>
                <button
                  type="button"
                  data-custom-select-close="true"
                  className={styles.closeBtn}
                  onClick={handleClose}
                  aria-label="بستن"
                >
                  <HiOutlineXMark />
                </button>
              </div>

              {showSearch && (
                <div className={styles.searchWrap}>
                  <div className={styles.searchInputBox}>
                    <HiOutlineMagnifyingGlass style={{ flexShrink: 0, fontSize: '1.05rem' }} />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="جستجو در گزینه‌ها..."
                      className={styles.searchInput}
                    />
                  </div>
                </div>
              )}

              <div className={styles.list}>
                {renderedEntries.length === 0 ? (
                  <div className={styles.emptyState}>موردی یافت نشد</div>
                ) : (
                  renderedEntries.map((entry) => {
                    if (entry.type === 'group') {
                      return (
                        <div key={entry.key} className={styles.groupLabel}>
                          {entry.label}
                        </div>
                      );
                    }
                    const { opt } = entry;
                    const active = opt.value === (displayOption ? displayOption.value : currentValue);
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        role="option"
                        aria-selected={active}
                        disabled={opt.disabled}
                        className={`${styles.option} ${active ? styles.optionActive : ''}`.trim()}
                        onClick={() => handleSelect(opt)}
                      >
                        <span className={styles.optionText}>{opt.label}</span>
                        {active && <HiOutlineCheck className={styles.optionCheck} />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
