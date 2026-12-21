// Clean checkouts can run tsc before Vite has materialized the registry
// files. When those files exist, TS resolves and checks the actual TSX.
declare module '*/ui-sources/SpotlightCard' {
  const SpotlightCard: import('react').ComponentType<{
    ambient:boolean; flare:boolean; grain:number; spotlightColor:string;
    intensity:number; borderGlow:number; proximity:number;
  }>;
  export default SpotlightCard;
}
declare module '*/ui-sources/bento-grid' {
  export const BentoGrid: import('react').ComponentType<import('react').PropsWithChildren<{className?:string}>>;
  export const BentoGridItem: import('react').ComponentType<{
    className?:string; title?:import('react').ReactNode; header?:import('react').ReactNode;
    description?:import('react').ReactNode; icon?:import('react').ReactNode;
  }>;
}
declare module '*/ui-sources/animated-background' {
  export const AnimatedBackground: import('react').ComponentType<import('react').PropsWithChildren<{
    className?:string; defaultValue?:string; transition?:import('motion/react').Transition
  }>>;
}
declare module '*/ui-sources/expandable' {
  export const Expandable: import('react').ComponentType<import('react').PropsWithChildren<{
    expanded:boolean; expandDirection:'vertical'; transitionDuration:number;
  }>>;
  export const ExpandableContent: import('react').ComponentType<import('react').HTMLAttributes<HTMLDivElement>>;
}
