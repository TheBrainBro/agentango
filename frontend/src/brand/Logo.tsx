import head from './head.webp';
import wordmark from './wordmark.webp';

/** The symbol and the name, side by side. They are the art of the brand kit: never recolored. */
export function Logo() {
  return (
    <span className="logo">
      <img src={head} width={41} height={32} alt="" />
      <img src={wordmark} width={106} height={22} alt="Agentango" />
    </span>
  );
}
