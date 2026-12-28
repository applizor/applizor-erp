import React, { LabelHTMLAttributes, forwardRef } from 'react';

export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {}

export const Label = forwardRef<HTMLLabelElement, LabelProps>(
    ({ className = '', ...props }, ref) => {
        return (
            <label
                ref={ref}
                className={`text-[12.5px] font-medium leading-snug text-slate-700 peer-disabled:cursor-not-allowed peer-disabled:opacity-60 ${className}`}
                {...props}
            />
        );
    }
);

Label.displayName = 'Label';
