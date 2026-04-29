import { useState } from 'react';

import { Zap, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface InjectDemoButtonProps {
  onInjected: (nodes: any[], edges: any[]) => void;
}

export default function InjectDemoButton({ onInjected }: InjectDemoButtonProps) {
  const [loading, setLoading] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);

  const handleInject = async () => {
    setLoading(true);
    try {
      const response = await fetch("http://localhost:8000/inject-chain", {
        method: "POST"
      });
      
      if (!response.ok) {
        throw new Error('Network response was not ok');
      }
      
      const data = await response.json();
      
      // Update node colors based on risk_score
      const newNodes = data.nodes.map((n: any) => {
        let label = 'NORMAL';
        if (n.risk_score > 0.7) label = 'MULE';
        else if (n.risk_score > 0.4) label = 'SUSPICIOUS';
        return { data: { ...n, label } };
      });
      
      const newEdges = data.edges.map((e: any) => ({ data: e }));
      
      // Update graph nodes
      onInjected(newNodes, newEdges);
      
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
    } catch (error) {
      console.error(error);
      alert('Failed to inject chain. Is the backend running?');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative">
      <button
        onClick={handleInject}
        disabled={loading}
        className={`flex items-center justify-center gap-3 w-full py-4 rounded-xl font-bold text-sm tracking-wide transition-all shadow-lg active:scale-[0.98] ${
          loading 
            ? 'bg-slate-200 text-slate-500 cursor-not-allowed' 
            : 'bg-slate-900 hover:bg-black text-white'
        }`}
      >
        {loading ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : (
          <span className="text-xl">⚡</span>
        )}
        {loading ? 'INJECTING...' : 'INJECT MULE CHAIN'}
      </button>

      <AnimatePresence>
        {showSuccess && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="absolute -bottom-10 left-0 right-0 text-center text-[11px] font-bold text-green-600 bg-green-50 py-1 rounded-lg border border-green-100"
          >
            Chain injected successfully!
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
