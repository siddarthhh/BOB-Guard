// React is in scope via jsx-runtime

interface Props {
  generatedAt: string;
}

export default function SampleBanner({ generatedAt }: Props) {
  const date = new Date(generatedAt).toUTCString();
  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      zIndex: 999,
      background: '#f59e0b',
      color: '#1a1a1a',
      textAlign: 'center',
      padding: '8px 16px',
      fontSize: '17px',
      fontWeight: 700,
      letterSpacing: '0.08em',
      borderBottom: '2px solid #d97706',
    }}>
      ⚠ SAMPLE DATA — generated {date}
    </div>
  );
}
