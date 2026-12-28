import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";

export function BoardButton(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Graph and board`}
      accessibilityHint={gt`Shows this thread's agents and what they put on the board`}
      onPress={props.onPress}
      className="size-11 shrink-0 items-center justify-center rounded-full active:bg-subtle"
    >
      <SymbolView
        name="point.3.connected.trianglepath.dotted"
        size={20}
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );
}
