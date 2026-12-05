import { useNavigate } from 'react-router-dom';

// A consistent back control for every screen. Goes to the previous page when there is
// history, otherwise falls back to a sensible route (home by default).
export default function BackBar({ title, fallback = '/' }) {
  const navigate = useNavigate();

  function goBack() {
    if (window.history.length > 1) navigate(-1);
    else navigate(fallback);
  }

  return (
    <button type="button" className="back-bar" onClick={goBack} aria-label="Go back">
      <span className="back-ic">←</span>
      {title && <span className="back-title">{title}</span>}
    </button>
  );
}
