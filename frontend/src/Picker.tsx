import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp, type LucideIcon } from "lucide-react";

type Props = {
  label: string;
  icon: LucideIcon;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
};

export function Picker({
  label,
  icon: Icon,
  value,
  options,
  onChange,
  disabled,
  className = "",
}: Props) {
  // Radix оставляет пустую строку для сброса выбора. У нас это вариант «По умолчанию».
  const selected = options.find((item) => item.value === value)?.label ?? value;
  return (
    <Select.Root
      value={"v" + value}
      disabled={disabled}
      onValueChange={(v) => onChange(v.slice(1))}
    >
      <Select.Trigger
        className={"picker " + className}
        aria-label={label}
        title={label + " · " + selected}
      >
        <Icon aria-hidden />
        <span className="truncate">{selected}</span>
        <Select.Icon asChild>
          <ChevronDown aria-hidden />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          align="start"
          sideOffset={6}
          collisionPadding={10}
          className="picker-menu"
        >
          <Select.ScrollUpButton>
            <ChevronUp />
          </Select.ScrollUpButton>
          <Select.Viewport>
            <Select.Group>
              <Select.Label className="picker-title">{label}</Select.Label>
              {options.map((item) => (
                <Select.Item
                  key={item.value}
                  value={"v" + item.value}
                  className="picker-choice"
                >
                  <Select.ItemText>{item.label}</Select.ItemText>
                  <Select.ItemIndicator>
                    <Check />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Group>
          </Select.Viewport>
          <Select.ScrollDownButton>
            <ChevronDown />
          </Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
