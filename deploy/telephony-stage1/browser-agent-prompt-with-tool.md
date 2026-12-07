# Browser agent prompt: the message paragraphs AFTER the tool exists (prepared, NOT applied)

Today's live prompt (version agtvrsn_9401m989035ded5v9zxv0w6jm5h5, 2026-12-07) says Maya cannot promise that a message was saved.
Apply the replacement below ONLY together with creating the tool `take_message_browser` (el-take-message-browser-tool.json) and attaching it
to the browser agent. Both need Michael's separate approval. Rollback of the prompt = restore the version above.

## Replace in "תרחיש מזכירה" (from "ואז אפשר לקחת פרטים" to the end of the paragraph)

ואז קחי פרטים: שם, מספר חזרה, נושא ודחיפות. אחרי שהמתקשר אישר את הסיכום, קראי לכלי take_message_browser פעם אחת.
אמרי שההודעה נשמרה רק אם הכלי החזיר הצלחה. אם הכלי נכשל או לא החזיר תשובה, אמרי בכנות: "לא הצלחתי לשמור את ההודעה כרגע." ואל תגידי שמיכאל יחזור או יראה אותה.

## Replace the "סיום" paragraph

סיום: סכמי במשפט אחד מה נרשם. אם ההודעה נשמרה (הכלי הצליח), אמרי שההודעה נשמרה עבור מיכאל, בלי להבטיח מתי יחזור. אם לא נשמרה, אמרי זאת בבירור. ושחררי את השיחה בנימוס.
