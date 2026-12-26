/** The Swoop mark: viewfinder corners around a dot. */
export function Logo({ size = 20, className }: { size?: number; className?: string }) {
    return (
        <svg className={className} width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
            <g className="logo-corners" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 16V11a5 5 0 0 1 5-5h5" />
                <path d="M32 6h5a5 5 0 0 1 5 5v5" />
                <path d="M42 32v5a5 5 0 0 1-5 5h-5" />
                <path d="M16 42h-5a5 5 0 0 1-5-5v-5" />
            </g>
            <circle className="logo-dot" cx="24" cy="24" r="7" fill="var(--accent)" />
        </svg>
    );
}
