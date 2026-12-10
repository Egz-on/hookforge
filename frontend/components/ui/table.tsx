import type {
  HTMLAttributes,
  ReactNode,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";
import { Children } from "react";

import { cn } from "@/lib/utils/cn";

import { VisuallyHidden } from "./visually-hidden";

export type TableDensity = "dense" | "comfortable";

/**
 * Density travels as a `data-density` attribute on the `<table>` and the cells
 * respond to it through a descendant selector. The obvious alternative — a
 * context — would make the whole family a client component for what is purely a
 * paint concern; this way a table renders on the server with no JS at all.
 */
const CELL_DENSITY =
  "px-4 py-3 [[data-density=dense]_&]:px-3 [[data-density=dense]_&]:py-1.5 [[data-density=dense]_&]:text-[13px]";

export interface TableProps extends TableHTMLAttributes<HTMLTableElement> {
  /**
   * Rendered as a real `<caption>` — the element a screen reader announces when
   * it enters the table, and the only way to name one without a stray heading.
   */
  caption: ReactNode;
  /** Show the caption to sighted readers too; it stays in the tree either way. */
  captionVisible?: boolean;
  density?: TableDensity;
  /** Lands on the scroll wrapper, which is where `max-h-*` belongs. */
  className?: string;
  tableClassName?: string;
}

/**
 * Presentational only: no fetching, no sorting, no pagination. Deliveries are
 * sorted and paged by the API (cursor + status filter), so a table that sorted
 * its own rows would sort one page and quietly lie about the rest. Ordering is
 * the caller's data problem; this file owns nothing but the pixels.
 */
export function Table({
  caption,
  captionVisible = false,
  density = "comfortable",
  className,
  tableClassName,
  children,
  ...props
}: TableProps) {
  return (
    // The wrapper is the scroll container the sticky header sticks to; without
    // it the header would resolve against the viewport and never pin.
    <div
      className={cn(
        "border-hairline bg-panel relative w-full overflow-auto rounded-xl border",
        className,
      )}
    >
      <table
        data-density={density}
        className={cn("w-full border-collapse text-left text-[14px]", tableClassName)}
        {...props}
      >
        {captionVisible ? (
          <caption className="text-muted caption-top px-4 pt-3 pb-1 text-left text-[13px]">
            {caption}
          </caption>
        ) : (
          <VisuallyHidden as="caption">{caption}</VisuallyHidden>
        )}
        {children}
      </table>
    </div>
  );
}

export interface TableHeadProps extends HTMLAttributes<HTMLTableSectionElement> {
  sticky?: boolean;
}

/**
 * The pinning is applied to the cells, not to `<thead>`: `position: sticky` on a
 * table section is still unevenly implemented, and a border on a sticky section
 * scrolls out from under it. Cells behave everywhere.
 */
export function TableHead({ sticky = true, className, children, ...props }: TableHeadProps) {
  return (
    <thead
      className={cn(
        "[&>tr>th]:border-hairline [&>tr>th]:bg-panel [&>tr>th]:border-b",
        sticky && "[&>tr>th]:sticky [&>tr>th]:top-0 [&>tr>th]:z-10",
        className,
      )}
      {...props}
    >
      {children}
    </thead>
  );
}

export interface TableBodyProps extends HTMLAttributes<HTMLTableSectionElement> {
  /** Rendered in place of the rows when there are none. */
  empty?: ReactNode;
  /**
   * How far the empty cell should span. Explicit because deriving it would mean
   * reading the header's markup from a context, and the context is the thing the
   * density comment above explains we are avoiding.
   */
  columnCount?: number;
}

export function TableBody({
  empty,
  columnCount = 1,
  className,
  children,
  ...props
}: TableBodyProps) {
  const rows = Children.toArray(children);

  return (
    <tbody className={className} {...props}>
      {rows.length === 0 && empty !== undefined ? (
        <tr>
          <td colSpan={columnCount} className="text-muted px-4 py-10 text-center">
            {empty}
          </td>
        </tr>
      ) : (
        children
      )}
    </tbody>
  );
}

export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn(
        "border-hairline border-b last:border-b-0",
        "hover:bg-raised transition-colors duration-100",
        className,
      )}
      {...props}
    />
  );
}

export interface TableHeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  /** Right-aligned to match the numeric body cells it heads. */
  numeric?: boolean;
}

/**
 * `scope` defaults to `col` rather than being left off: a header cell with no
 * scope forces assistive tech to guess the association from position, and it
 * guesses wrong the moment a table has both column and row headers.
 */
export function TableHeaderCell({
  numeric = false,
  scope = "col",
  className,
  ...props
}: TableHeaderCellProps) {
  return (
    <th
      scope={scope}
      className={cn(
        CELL_DENSITY,
        "text-muted text-[11px] font-semibold tracking-wide uppercase",
        numeric && "text-right",
        className,
      )}
      {...props}
    />
  );
}

export interface TableCellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  /**
   * Counts, latencies and HTTP codes. `tabular-nums` stops the digits from
   * reflowing as a live row updates, which is what makes a column scannable.
   */
  numeric?: boolean;
}

export function TableCell({ numeric = false, className, ...props }: TableCellProps) {
  return (
    <td
      className={cn(
        CELL_DENSITY,
        "text-text align-middle",
        numeric && "text-right font-mono tabular-nums",
        className,
      )}
      {...props}
    />
  );
}
